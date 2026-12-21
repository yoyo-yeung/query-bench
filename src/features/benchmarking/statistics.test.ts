import { describe, expect, it } from 'vitest'
import {
  calculateSpeedup,
  calculateStatistics,
  summarizeMeasurements,
} from './statistics'
import type { BenchmarkRawMeasurement } from './types'

describe('benchmark statistics', () => {
  it('calculates known summary values', () => {
    const statistics = calculateStatistics({
      values: [10, 20, 30, 40],
      sampleCount: 4,
      failureCount: 0,
    })

    expect(statistics.minimumMs).toBe(10)
    expect(statistics.maximumMs).toBe(40)
    expect(statistics.meanMs).toBe(25)
    expect(statistics.medianMs).toBe(25)
    expect(statistics.standardDeviationMs).toBeCloseTo(12.9099, 3)
    expect(statistics.p95Ms).toBe(38.5)
    expect(statistics.validCount).toBe(4)
  })

  it('handles zero, missing and invalid measurements', () => {
    const statistics = calculateStatistics({
      values: [0, Number.NaN, Number.POSITIVE_INFINITY, -1],
      sampleCount: 4,
      failureCount: 1,
    })

    expect(statistics.minimumMs).toBe(0)
    expect(statistics.maximumMs).toBe(0)
    expect(statistics.meanMs).toBe(0)
    expect(statistics.medianMs).toBe(0)
    expect(statistics.standardDeviationMs).toBeNull()
    expect(statistics.p95Ms).toBe(0)
    expect(statistics.validCount).toBe(1)
    expect(statistics.failureCount).toBe(1)
  })

  it('calculates speedup and percentage change', () => {
    expect(calculateSpeedup(100, 50)).toEqual({
      speedupRatio: 2,
      percentageChange: -50,
    })
    expect(calculateSpeedup(0, 10)).toEqual({
      speedupRatio: null,
      percentageChange: null,
    })
    expect(calculateSpeedup(100, 0)).toEqual({
      speedupRatio: null,
      percentageChange: null,
    })
  })

  it('excludes warm-ups from summary statistics', () => {
    const measurements: BenchmarkRawMeasurement[] = [
      {
        variant: 'baseline',
        iteration: 1,
        phase: 'warmup',
        status: 'success',
        startedAt: '2025-01-01T00:00:00.000Z',
        engineDurationMs: 1_000,
      },
      {
        variant: 'candidate',
        iteration: 1,
        phase: 'warmup',
        status: 'success',
        startedAt: '2025-01-01T00:00:00.000Z',
        engineDurationMs: 1_000,
      },
      {
        variant: 'baseline',
        iteration: 1,
        phase: 'measured',
        status: 'success',
        startedAt: '2025-01-01T00:00:00.000Z',
        engineDurationMs: 20,
      },
      {
        variant: 'candidate',
        iteration: 1,
        phase: 'measured',
        status: 'success',
        startedAt: '2025-01-01T00:00:00.000Z',
        engineDurationMs: 10,
      },
    ]

    const summary = summarizeMeasurements(measurements)
    expect(summary.baseline.meanMs).toBe(20)
    expect(summary.candidate.meanMs).toBe(10)
    expect(summary.speedupRatio).toBe(2)
    expect(
      summarizeMeasurements([
        ...measurements,
        {
          ...measurements[2],
          iteration: 2,
        },
      ]).speedupRatio,
    ).toBeNull()
  })
})
