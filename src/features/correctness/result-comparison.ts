import type { QueryResult } from '../sql-execution/database/protocol'
import {
  ResultComparisonConfigSchema,
  type ColumnDifference,
  type ResultComparisonConfig,
  type ResultComparisonReport,
  type RowDifference,
  type ValueDifference,
} from './types'

type DecimalValue = {
  coefficient: bigint
  scale: number
}

const INTEGER_TYPES = new Set([20, 21, 23])
const FLOAT_TYPES = new Set([700, 701])
const NUMERIC_TYPES = new Set([1700])
const DATE_TYPES = new Set([1082, 1114, 1184])

export class ResultComparisonService {
  compare(
    baseline: QueryResult,
    candidate: QueryResult,
    input: ResultComparisonConfig,
  ): ResultComparisonReport {
    const config = ResultComparisonConfigSchema.parse(input)
    const columnDifferences = compareColumns(baseline, candidate)
    const columnCompatible = columnDifferences.length === 0
    const baselineRowCount = baseline.rows.length
    const candidateRowCount = candidate.rows.length
    const rowCountDifference = baselineRowCount - candidateRowCount

    const duplicateColumns = [baseline, candidate].some(
      (result) =>
        new Set(result.columns.map((column) => column.name)).size !==
        result.columns.length,
    )
    const missingValues = [baseline, candidate].some((result) =>
      result.rows.some((row) =>
        result.columns.some((column) => !Object.hasOwn(row, column.name)),
      ),
    )
    if (
      baseline.truncated ||
      candidate.truncated ||
      duplicateColumns ||
      missingValues
    ) {
      return {
        status: 'inconclusive',
        mode: config.mode,
        floatingTolerance: config.floatingTolerance,
        baselineRowCount,
        candidateRowCount,
        rowCountDifference,
        columnCompatible,
        columnDifferences,
        missingRows: [],
        unexpectedRows: [],
        differingRows: [],
        inconclusiveReason: duplicateColumns
          ? 'Duplicate column names cannot be compared safely. Use unique SQL aliases.'
          : missingValues
            ? 'One or more result fields are missing after decoding.'
            : 'One or more query results were truncated. A complete result is required.',
      }
    }

    if (!columnCompatible) {
      return {
        status: 'incompatible-schema',
        mode: config.mode,
        floatingTolerance: config.floatingTolerance,
        baselineRowCount,
        candidateRowCount,
        rowCountDifference,
        columnCompatible,
        columnDifferences,
        missingRows: [],
        unexpectedRows: [],
        differingRows: [],
      }
    }

    const comparison =
      config.mode === 'ordered'
        ? compareOrdered(baseline, candidate, config)
        : compareMultiset(baseline, candidate, config)
    const status =
      'inconclusiveReason' in comparison && comparison.inconclusiveReason
        ? 'inconclusive'
        : comparison.missingRows.length === 0 &&
            comparison.unexpectedRows.length === 0 &&
            comparison.differingRows.length === 0
          ? 'equivalent'
          : 'different'

    return {
      status,
      mode: config.mode,
      floatingTolerance: config.floatingTolerance,
      baselineRowCount,
      candidateRowCount,
      rowCountDifference,
      columnCompatible,
      columnDifferences,
      ...comparison,
    }
  }
}

function compareColumns(
  baseline: QueryResult,
  candidate: QueryResult,
): ColumnDifference[] {
  const differences: ColumnDifference[] = []
  const maxLength = Math.max(baseline.columns.length, candidate.columns.length)

  for (let index = 0; index < maxLength; index += 1) {
    const baselineColumn = baseline.columns[index]
    const candidateColumn = candidate.columns[index]
    if (!baselineColumn) {
      differences.push({
        column: candidateColumn?.name ?? `column-${index}`,
        candidateDataTypeId: candidateColumn?.dataTypeId,
        reason: 'unexpected',
      })
      continue
    }
    if (!candidateColumn) {
      differences.push({
        column: baselineColumn.name,
        baselineDataTypeId: baselineColumn.dataTypeId,
        reason: 'missing',
      })
      continue
    }
    if (
      baselineColumn.name !== candidateColumn.name ||
      baselineColumn.dataTypeId !== candidateColumn.dataTypeId
    ) {
      differences.push({
        column: baselineColumn.name,
        baselineDataTypeId: baselineColumn.dataTypeId,
        candidateDataTypeId: candidateColumn.dataTypeId,
        reason:
          baselineColumn.name === candidateColumn.name
            ? 'type-mismatch'
            : 'missing',
      })
    }
  }
  return differences
}

function compareOrdered(
  baseline: QueryResult,
  candidate: QueryResult,
  config: ResultComparisonConfig,
): {
  missingRows: RowDifference[]
  unexpectedRows: RowDifference[]
  differingRows: RowDifference[]
} {
  const missingRows: RowDifference[] = []
  const unexpectedRows: RowDifference[] = []
  const differingRows: RowDifference[] = []
  const sharedLength = Math.min(baseline.rows.length, candidate.rows.length)

  for (let index = 0; index < sharedLength; index += 1) {
    const valueDifferences = compareRows(
      baseline.rows[index],
      candidate.rows[index],
      baseline.columns,
      config,
    )
    if (valueDifferences.length > 0) {
      differingRows.push({
        kind: 'differing',
        baselineIndex: index,
        candidateIndex: index,
        baselineRow: baseline.rows[index],
        candidateRow: candidate.rows[index],
        valueDifferences,
      })
    }
  }

  for (let index = sharedLength; index < baseline.rows.length; index += 1) {
    missingRows.push({
      kind: 'missing',
      baselineIndex: index,
      baselineRow: baseline.rows[index],
      valueDifferences: [],
    })
  }
  for (let index = sharedLength; index < candidate.rows.length; index += 1) {
    unexpectedRows.push({
      kind: 'unexpected',
      candidateIndex: index,
      candidateRow: candidate.rows[index],
      valueDifferences: [],
    })
  }

  return { missingRows, unexpectedRows, differingRows }
}

function compareMultiset(
  baseline: QueryResult,
  candidate: QueryResult,
  config: ResultComparisonConfig,
): {
  missingRows: RowDifference[]
  unexpectedRows: RowDifference[]
  differingRows: RowDifference[]
  inconclusiveReason?: string
} {
  const candidateByKey = new Map<string, number[]>()
  candidate.rows.forEach((row, index) => {
    const key = rowKey(row, candidate.columns)
    const indices = candidateByKey.get(key) ?? []
    indices.push(index)
    candidateByKey.set(key, indices)
  })

  const usedCandidate = new Set<number>()
  const unmatchedBaseline: number[] = []
  baseline.rows.forEach((row, baselineIndex) => {
    const key = rowKey(row, baseline.columns)
    const candidateIndices = candidateByKey.get(key) ?? []
    const candidateIndex = candidateIndices.pop()
    if (candidateIndex === undefined) {
      unmatchedBaseline.push(baselineIndex)
    } else {
      usedCandidate.add(candidateIndex)
    }
  })

  const unmatchedCandidate = candidate.rows
    .map((_, index) => index)
    .filter((index) => !usedCandidate.has(index))

  if (
    config.floatingTolerance > 0 &&
    baseline.columns.some((column) => FLOAT_TYPES.has(column.dataTypeId)) &&
    unmatchedBaseline.length > 0 &&
    baseline.rows.length === candidate.rows.length
  ) {
    // Exact matches can compete with approximate matches. Search all rows
    // for a one-to-one assignment, with a hard bound on main-thread work.
    const size = baseline.rows.length
    if (size > 200) {
      return {
        missingRows: [],
        unexpectedRows: [],
        differingRows: [],
        inconclusiveReason:
          'Approximate multiset matching is limited to 200 rows when exact row matching fails.',
      }
    }
    const edges = baseline.rows.map((row) =>
      candidate.rows.flatMap((other, index) =>
        compareRows(row, other, baseline.columns, config).length === 0
          ? [index]
          : [],
      ),
    )
    const assigned = new Map<number, number>()
    const match = (left: number, visited: Set<number>): boolean => {
      for (const right of edges[left]) {
        if (visited.has(right)) continue
        visited.add(right)
        const previous = assigned.get(right)
        if (previous === undefined || match(previous, visited)) {
          assigned.set(right, left)
          return true
        }
      }
      return false
    }
    if (edges.every((_, index) => match(index, new Set()))) {
      return { missingRows: [], unexpectedRows: [], differingRows: [] }
    }
  }

  const missingRows = unmatchedBaseline.map((baselineIndex) => ({
    kind: 'missing' as const,
    baselineIndex,
    baselineRow: baseline.rows[baselineIndex],
    valueDifferences: [],
  }))
  const unexpectedRows = unmatchedCandidate.map((candidateIndex) => ({
    kind: 'unexpected' as const,
    candidateIndex,
    candidateRow: candidate.rows[candidateIndex],
    valueDifferences: [],
  }))
  const differingRows: RowDifference[] = []

  const pairedCount = Math.min(
    unmatchedBaseline.length,
    unmatchedCandidate.length,
  )
  for (let index = 0; index < pairedCount; index += 1) {
    const baselineIndex = unmatchedBaseline[index]
    const candidateIndex = unmatchedCandidate[index]
    const valueDifferences = compareRows(
      baseline.rows[baselineIndex],
      candidate.rows[candidateIndex],
      baseline.columns,
      config,
    )
    if (valueDifferences.length > 0) {
      differingRows.push({
        kind: 'differing',
        baselineIndex,
        candidateIndex,
        baselineRow: baseline.rows[baselineIndex],
        candidateRow: candidate.rows[candidateIndex],
        valueDifferences,
      })
    }
  }

  return { missingRows, unexpectedRows, differingRows }
}

function compareRows(
  baselineRow: Record<string, unknown>,
  candidateRow: Record<string, unknown>,
  columns: QueryResult['columns'],
  config: ResultComparisonConfig,
): ValueDifference[] {
  const differences: ValueDifference[] = []
  for (const column of columns) {
    const baselineValue = baselineRow[column.name]
    const candidateValue = candidateRow[column.name]
    if (
      !compareValues(
        baselineValue,
        candidateValue,
        column.dataTypeId,
        config.floatingTolerance,
      )
    ) {
      differences.push({
        column: column.name,
        baselineValue,
        candidateValue,
        baselineType: getTypeName(baselineValue),
        candidateType: getTypeName(candidateValue),
      })
    }
  }
  return differences
}

function rowKey(
  row: Record<string, unknown>,
  columns: QueryResult['columns'],
): string {
  return JSON.stringify(
    columns.map((column) =>
      canonicalValue(row[column.name], column.dataTypeId),
    ),
  )
}

function canonicalValue(value: unknown, dataTypeId: number): string {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (DATE_TYPES.has(dataTypeId)) {
    return `date:${normaliseDate(value)}`
  }
  if (INTEGER_TYPES.has(dataTypeId) || NUMERIC_TYPES.has(dataTypeId)) {
    const decimal = parseDecimal(value)
    return decimal
      ? `numeric:${decimalKey(decimal)}`
      : `type:${getTypeName(value)}:${String(value)}`
  }
  if (FLOAT_TYPES.has(dataTypeId)) {
    const decimal = parseDecimal(value)
    return decimal
      ? `float:${decimalKey(decimal)}`
      : `type:${getTypeName(value)}:${String(value)}`
  }
  if (value instanceof Date) return `date:${value.toISOString()}`
  if (typeof value === 'object') {
    return `object:${canonicalJson(value)}`
  }
  return `${getTypeName(value)}:${String(value)}`
}

function compareValues(
  baseline: unknown,
  candidate: unknown,
  dataTypeId: number,
  floatingTolerance: number,
): boolean {
  if (Object.is(baseline, candidate)) return true
  if (baseline === null || candidate === null) {
    return baseline === candidate
  }
  if (
    !DATE_TYPES.has(dataTypeId) &&
    getTypeName(baseline) !== getTypeName(candidate)
  ) {
    return false
  }
  if (DATE_TYPES.has(dataTypeId)) {
    return normaliseDate(baseline) === normaliseDate(candidate)
  }
  if (INTEGER_TYPES.has(dataTypeId) || NUMERIC_TYPES.has(dataTypeId)) {
    const baselineDecimal = parseDecimal(baseline)
    const candidateDecimal = parseDecimal(candidate)
    return (
      baselineDecimal !== null &&
      candidateDecimal !== null &&
      decimalEqual(baselineDecimal, candidateDecimal)
    )
  }
  if (FLOAT_TYPES.has(dataTypeId)) {
    const baselineDecimal = parseDecimal(baseline)
    const candidateDecimal = parseDecimal(candidate)
    if (baselineDecimal === null || candidateDecimal === null) {
      return false
    }
    if (decimalEqual(baselineDecimal, candidateDecimal)) return true
    return decimalWithinTolerance(
      baselineDecimal,
      candidateDecimal,
      floatingTolerance,
    )
  }
  if (baseline instanceof Date || candidate instanceof Date) {
    return normaliseDate(baseline) === normaliseDate(candidate)
  }
  if (typeof baseline === 'object' && typeof candidate === 'object') {
    return canonicalJson(baseline) === canonicalJson(candidate)
  }
  return baseline === candidate
}

function parseDecimal(value: unknown): DecimalValue | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null
    return parseDecimal(String(value))
  }
  if (typeof value === 'bigint') return { coefficient: value, scale: 0 }
  if (typeof value !== 'string') return null
  const match = /^([+-]?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(
    value.trim(),
  )
  if (!match) return null
  const sign = match[1] === '-' ? -1n : 1n
  const fraction = match[3] ?? ''
  const exponent = Number(match[4] ?? 0)
  const digits = `${match[2]}${fraction}`
  let coefficient = BigInt(digits) * sign
  let scale = fraction.length - exponent
  if (scale < 0) {
    coefficient *= 10n ** BigInt(-scale)
    scale = 0
  }
  while (scale > 0 && coefficient % 10n === 0n) {
    coefficient /= 10n
    scale -= 1
  }
  return { coefficient, scale }
}

function decimalKey(value: DecimalValue): string {
  return `${value.coefficient.toString()}e-${value.scale}`
}

function decimalEqual(left: DecimalValue, right: DecimalValue): boolean {
  const scale = Math.max(left.scale, right.scale)
  const leftCoefficient = left.coefficient * 10n ** BigInt(scale - left.scale)
  const rightCoefficient =
    right.coefficient * 10n ** BigInt(scale - right.scale)
  return leftCoefficient === rightCoefficient
}

function decimalWithinTolerance(
  left: DecimalValue,
  right: DecimalValue,
  tolerance: number,
): boolean {
  const limit = parseDecimal(tolerance)
  if (!limit) return false
  const scale = Math.max(left.scale, right.scale, limit.scale)
  const leftCoefficient = left.coefficient * 10n ** BigInt(scale - left.scale)
  const rightCoefficient =
    right.coefficient * 10n ** BigInt(scale - right.scale)
  const difference = leftCoefficient - rightCoefficient
  const absolute = difference < 0n ? -difference : difference
  return absolute <= limit.coefficient * 10n ** BigInt(scale - limit.scale)
}

function normaliseDate(value: unknown): string {
  if (value instanceof Date) return value.toISOString().replace(/Z$/, '000Z')
  if (typeof value === 'string') {
    // PostgreSQL emits space-separated timestamps and hour-only offsets.
    // Use explicit ISO syntax to avoid host-dependent legacy date parsing.
    const date =
      /^(\d{4,6}|[+-]\d{6})(-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?)(Z|[+-]\d{2}(?::?\d{2})?)?)?$/.exec(
        value,
      )
    if (!date) return value
    const [, year, day, time = '00:00:00', zone = 'Z'] = date
    const isoYear = /^\d{5,6}$/.test(year) ? `+${year.padStart(6, '0')}` : year
    const isoZone = /^[+-]\d{2}$/.test(zone) ? `${zone}:00` : zone
    const parsed = Date.parse(`${isoYear}${day}T${time}${isoZone}`)
    if (Number.isFinite(parsed)) {
      const fraction = /\.(\d+)$/.exec(time)?.[1] ?? ''
      return new Date(parsed)
        .toISOString()
        .replace(/Z$/, fraction.slice(3).padEnd(3, '0') + 'Z')
    }
  }
  return String(value)
}

function canonicalJson(value: object): string {
  return JSON.stringify(value, (_, nestedValue: unknown) => {
    if (nestedValue instanceof Date) return nestedValue.toISOString()
    if (typeof nestedValue === 'bigint') {
      return `bigint:${nestedValue.toString()}`
    }
    if (
      typeof nestedValue === 'object' &&
      nestedValue !== null &&
      !Array.isArray(nestedValue)
    ) {
      return Object.fromEntries(
        Object.entries(nestedValue).sort(([left], [right]) =>
          left.localeCompare(right),
        ),
      )
    }
    return nestedValue
  })
}

function getTypeName(value: unknown): string {
  if (value === null) return 'null'
  if (value instanceof Date) return 'date'
  if (Array.isArray(value)) return 'array'
  return typeof value
}
