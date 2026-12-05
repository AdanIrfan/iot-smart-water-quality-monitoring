import { describe, expect, it } from 'vitest'
import { PRESETS } from '../../config.ts'
import { assess } from '../assessment.ts'

const preset = (id: string) => PRESETS.find((p) => p.id === id)!.values

describe('assess', () => {
  it('GOOD water preset is GOOD', () => {
    const a = assess(preset('good'))
    expect(a.level).toBe('GOOD')
    expect(a.issues).toEqual([])
  })

  it('MODERATE water preset is WARNING and names pH and turbidity only', () => {
    const a = assess(preset('moderate'))
    expect(a.level).toBe('WARNING')
    expect(a.issues.map((i) => i.key)).toEqual(['ph', 'turbidity'])
    expect(a.params.tds).toBe('normal')
  })

  it('POOR water preset is CRITICAL on all three parameters', () => {
    const a = assess(preset('poor'))
    expect(a.level).toBe('CRITICAL')
    expect(a.issues.map((i) => [i.key, i.severity])).toEqual([
      ['ph', 'critical'],
      ['turbidity', 'critical'],
      ['tds', 'critical'],
    ])
  })

  it('threshold boundaries are inclusive of the limit', () => {
    expect(assess({ ph: 6.5, turbidity: 5, tds: 500, temperature: 20 }).level).toBe('GOOD')
    expect(assess({ ph: 8.5, turbidity: 5, tds: 500, temperature: 20 }).level).toBe('GOOD')
    expect(assess({ ph: 8.51, turbidity: 5, tds: 500, temperature: 20 }).level).toBe('WARNING')
    expect(assess({ ph: 7, turbidity: 5.01, tds: 500, temperature: 20 }).level).toBe('WARNING')
    expect(assess({ ph: 7, turbidity: 2, tds: 500.1, temperature: 20 }).level).toBe('WARNING')
  })

  it('temperature never changes the assessment level', () => {
    const hot = assess({ ...preset('good'), temperature: 49 })
    expect(hot.level).toBe('GOOD')
    expect(hot.temperatureNotice).toBe(true)
  })
})
