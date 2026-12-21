import type { BenchmarkRawMeasurement, BenchmarkStatistics } from './types'

export type StatisticsInput = {
  values: number[]
  failureCount: number
  sampleCount: number
}

function percentile(values: number[], percentileValue: number): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((left, right) => left - right)
  const index = (percentileValue / 100) * (sorted.length - 1)
  const lower = Math.floor(index)
  const upper = Math.ceil(index)
  if (lower === upper) return sorted[lower]
  const fraction = index - lower
  return sorted[lower] + (sorted[upper] - sorted[lower]) * fraction
}

export function calculateStatistics(
  input: StatisticsInput,
): BenchmarkStatistics {
  const validValues = input.values.filter(
    (value) => Number.isFinite(value) && value >= 0,
  )
  const validCount = validValues.length
  const mean =
    validCount === 0
      ? null
      : validValues.reduce((total, value) => total + value, 0) / validCount
  const sorted = [...validValues].sort((left, right) => left - right)
  const median =
    sorted.length === 0
      ? null
      : sorted.length % 2 === 1
        ? sorted[Math.floor(sorted.length / 2)]
        : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2
  const standardDeviation =
    validCount < 2 || mean === null
      ? null
      : Math.sqrt(
          validValues.reduce((total, value) => total + (value - mean) ** 2, 0) /
            (validCount - 1),
        )

  return {
    sampleCount: input.sampleCount,
    validCount,
    failureCount: input.failureCount,
    minimumMs: validCount === 0 ? null : Math.min(...validValues),
    maximumMs: validCount === 0 ? null : Math.max(...validValues),
    meanMs: mean,
    medianMs: median,
    standardDeviationMs: standardDeviation,
    p95Ms: percentile(validValues, 95),
  }
}

export function calculateSpeedup(
  baselineMeanMs: number | null,
  candidateMeanMs: number | null,
): {
  speedupRatio: number | null
  percentageChange: number | null
} {
  if (
    baselineMeanMs === null ||
    candidateMeanMs === null ||
    baselineMeanMs <= 0 ||
    candidateMeanMs < 0 ||
    !Number.isFinite(baselineMeanMs) ||
    !Number.isFinite(candidateMeanMs)
  ) {
    return { speedupRatio: null, percentageChange: null }
  }

  if (candidateMeanMs === 0) {
    return {
      speedupRatio: null,
      percentageChange: -100,
    }
  }

  return {
    speedupRatio: baselineMeanMs / candidateMeanMs,
    percentageChange:
      ((candidateMeanMs - baselineMeanMs) / baselineMeanMs) * 100,
  }
}

export function summarizeMeasurements(
  measurements: BenchmarkRawMeasurement[],
): {
  baseline: BenchmarkStatistics
  candidate: BenchmarkStatistics
  speedupRatio: number | null
  percentageChange: number | null
} {
  const measured = measurements.filter(
    (measurement) => measurement.phase === 'measured',
  )
  const baseline = measured.filter(
    (measurement) => measurement.variant === 'baseline',
  )
  const candidate = measured.filter(
    (measurement) => measurement.variant === 'candidate',
  )
  const baselineValues = baseline
    .filter(
      (
        measurement,
      ): measurement is BenchmarkRawMeasurement & {
        engineDurationMs: number
      } =>
        measurement.status === 'success' &&
        measurement.engineDurationMs !== undefined,
    )
    .map((measurement) => measurement.engineDurationMs)
  const candidateValues = candidate
    .filter(
      (
        measurement,
      ): measurement is BenchmarkRawMeasurement & {
        engineDurationMs: number
      } =>
        measurement.status === 'success' &&
        measurement.engineDurationMs !== undefined,
    )
    .map((measurement) => measurement.engineDurationMs)
  const baselineStats = calculateStatistics({
    values: baselineValues,
    failureCount: baseline.filter(
      (measurement) => measurement.status === 'failure',
    ).length,
    sampleCount: baseline.length,
  })
  const candidateStats = calculateStatistics({
    values: candidateValues,
    failureCount: candidate.filter(
      (measurement) => measurement.status === 'failure',
    ).length,
    sampleCount: candidate.length,
  })
  const complete = [baselineStats, candidateStats].every(
    (stats) =>
      stats.validCount === stats.sampleCount && stats.failureCount === 0,
  )
  const speedup = complete
    ? calculateSpeedup(baselineStats.meanMs, candidateStats.meanMs)
    : { speedupRatio: null, percentageChange: null }

  return {
    baseline: baselineStats,
    candidate: candidateStats,
    ...speedup,
  }
}
