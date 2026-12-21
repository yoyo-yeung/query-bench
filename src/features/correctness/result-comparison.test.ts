import { describe, expect, it } from 'vitest'
import type { QueryResult } from '../sql-execution/database/protocol'
import { ResultComparisonService } from './result-comparison'

function result(
  rows: Record<string, unknown>[],
  columns = [{ name: 'value', dataTypeId: 23 }],
  truncated = false,
): QueryResult {
  return {
    rows,
    columns,
    truncated,
    durationMs: 1,
  }
}

describe('ResultComparisonService', () => {
  const service = new ResultComparisonService()

  it('recognizes ordered row differences', () => {
    const report = service.compare(
      result([{ value: 1 }, { value: 2 }]),
      result([{ value: 2 }, { value: 1 }]),
      { mode: 'ordered', floatingTolerance: 0 },
    )

    expect(report.status).toBe('different')
    expect(report.differingRows).toHaveLength(2)
  })

  it('compares order-independent multisets with duplicate multiplicity', () => {
    const report = service.compare(
      result([{ value: 1 }, { value: 1 }, { value: 2 }]),
      result([{ value: 2 }, { value: 1 }, { value: 1 }]),
      { mode: 'multiset', floatingTolerance: 0 },
    )

    expect(report.status).toBe('equivalent')

    const duplicateMismatch = service.compare(
      result([{ value: 1 }, { value: 1 }, { value: 2 }]),
      result([{ value: 2 }, { value: 1 }, { value: 3 }]),
      { mode: 'multiset', floatingTolerance: 0 },
    )
    expect(duplicateMismatch.status).toBe('different')
    expect(duplicateMismatch.missingRows).toHaveLength(1)
    expect(duplicateMismatch.unexpectedRows).toHaveLength(1)
  })

  it('handles NULL values and empty results', () => {
    expect(
      service.compare(result([{ value: null }]), result([{ value: null }]), {
        mode: 'multiset',
        floatingTolerance: 0,
      }).status,
    ).toBe('equivalent')
    expect(
      service.compare(result([]), result([]), {
        mode: 'ordered',
        floatingTolerance: 0,
      }).status,
    ).toBe('equivalent')
  })

  it('reports row count differences and missing/unexpected rows', () => {
    const report = service.compare(
      result([{ value: 1 }, { value: 2 }]),
      result([{ value: 1 }]),
      { mode: 'multiset', floatingTolerance: 0 },
    )

    expect(report.status).toBe('different')
    expect(report.rowCountDifference).toBe(1)
    expect(report.missingRows).toHaveLength(1)
    expect(report.unexpectedRows).toHaveLength(0)
  })

  it('reports incompatible schemas and type differences', () => {
    const report = service.compare(
      result([{ value: 1 }], [{ name: 'value', dataTypeId: 23 }]),
      result([{ value: '1' }], [{ name: 'value', dataTypeId: 25 }]),
      { mode: 'ordered', floatingTolerance: 0 },
    )

    expect(report.status).toBe('incompatible-schema')
    expect(report.columnDifferences).toHaveLength(1)

    const valueTypeReport = service.compare(
      result([{ value: 1 }], [{ name: 'value', dataTypeId: 25 }]),
      result([{ value: '1' }], [{ name: 'value', dataTypeId: 25 }]),
      { mode: 'ordered', floatingTolerance: 0 },
    )
    expect(valueTypeReport.status).toBe('different')
    expect(valueTypeReport.differingRows[0].valueDifferences[0]).toMatchObject({
      baselineType: 'number',
      candidateType: 'string',
    })
  })

  it('preserves numeric precision for exact numeric values', () => {
    const report = service.compare(
      result(
        [{ value: '9007199254740993' }],
        [{ name: 'value', dataTypeId: 1700 }],
      ),
      result(
        [{ value: '9007199254740992' }],
        [{ name: 'value', dataTypeId: 1700 }],
      ),
      { mode: 'ordered', floatingTolerance: 0 },
    )

    expect(report.status).toBe('different')
  })

  it('normalizes dates and supports floating tolerance', () => {
    const dateReport = service.compare(
      result(
        [{ value: new Date('2025-01-01T00:00:00.000Z') }],
        [{ name: 'value', dataTypeId: 1184 }],
      ),
      result(
        [{ value: '2025-01-01T00:00:00Z' }],
        [{ name: 'value', dataTypeId: 1184 }],
      ),
      { mode: 'ordered', floatingTolerance: 0 },
    )
    expect(dateReport.status).toBe('equivalent')

    const toleranceReport = service.compare(
      result([{ value: 1 }], [{ name: 'value', dataTypeId: 701 }]),
      result([{ value: 1.000001 }], [{ name: 'value', dataTypeId: 701 }]),
      { mode: 'ordered', floatingTolerance: 0.00001 },
    )
    expect(toleranceReport.status).toBe('equivalent')
  })

  it('finds one-to-one approximate matches even when exact matches compete', () => {
    const columns = [{ name: 'value', dataTypeId: 701 }]
    const report = service.compare(
      result([{ value: 0 }, { value: 0.1 }], columns),
      result([{ value: 0.1 }, { value: 0.2 }], columns),
      { mode: 'multiset', floatingTolerance: 0.11 },
    )
    expect(report.status).toBe('equivalent')
  })

  it('marks duplicate result column names inconclusive', () => {
    const duplicate = result(
      [{ value: 1 }],
      [
        { name: 'value', dataTypeId: 23 },
        { name: 'value', dataTypeId: 23 },
      ],
    )
    expect(
      service.compare(duplicate, duplicate, {
        mode: 'multiset',
        floatingTolerance: 0,
      }).status,
    ).toBe('inconclusive')
  })

  it('distinguishes timestamps at microsecond precision', () => {
    const columns = [{ name: 'value', dataTypeId: 1184 }]
    expect(
      service.compare(
        result([{ value: '2025-01-01 00:00:00.000001+00' }], columns),
        result([{ value: '2025-01-01 00:00:00.000002+00' }], columns),
        { mode: 'ordered', floatingTolerance: 0 },
      ).status,
    ).toBe('different')
  })

  it('distinguishes timezone-less timestamps across a DST gap', () => {
    const columns = [{ name: 'value', dataTypeId: 1114 }]
    expect(
      service.compare(
        result([{ value: '2025-03-09 02:30:00' }], columns),
        result([{ value: '2025-03-09 03:30:00' }], columns),
        { mode: 'ordered', floatingTolerance: 0 },
      ).status,
    ).toBe('different')
  })

  it('distinguishes extended-year wall-clock timestamps across a DST gap', () => {
    const columns = [{ name: 'value', dataTypeId: 1114 }]
    for (const mode of ['ordered', 'multiset'] as const) {
      expect(
        service.compare(
          result([{ value: '10000-03-12 02:30:00' }], columns),
          result([{ value: '10000-03-12 03:30:00' }], columns),
          { mode, floatingTolerance: 0 },
        ).status,
      ).toBe('different')
    }
  })

  it('distinguishes subnormal floats at zero tolerance', () => {
    const columns = [{ name: 'value', dataTypeId: 701 }]
    expect(
      service.compare(
        result([{ value: 0 }], columns),
        result([{ value: Number.MIN_VALUE }], columns),
        {
          mode: 'ordered',
          floatingTolerance: 0,
        },
      ).status,
    ).toBe('different')
  })

  it('rejects decoded rows with missing fields', () => {
    expect(
      service.compare(result([{}]), result([{}]), {
        mode: 'multiset',
        floatingTolerance: 0,
      }).status,
    ).toBe('inconclusive')
  })

  it('marks truncated previews inconclusive', () => {
    const report = service.compare(
      result([{ value: 1 }], undefined, true),
      result([{ value: 1 }]),
      { mode: 'ordered', floatingTolerance: 0 },
    )

    expect(report.status).toBe('inconclusive')
    expect(report.inconclusiveReason).toContain('truncated')
  })
})
