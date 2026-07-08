import { describe, expect, it } from 'vitest'
import { computeTargets, formatClock, formatT, type VodState } from './messages'

function vod(partial: Partial<VodState> & { tabId: number }): VodState {
  return {
    videoId: String(partial.tabId),
    title: 't',
    channel: 'c',
    createdAtMs: 0,
    currentTimeSec: 0,
    durationSec: 3600,
    isLive: false,
    atLive: false,
    ...partial,
  }
}

describe('computeTargets', () => {
  it('実時刻差に応じた目標オフセットを計算する', () => {
    // 基準: 10:00:00開始、現在 +100s → 実時刻 10:01:40
    const source = vod({ tabId: 1, createdAtMs: 10_000_000, currentTimeSec: 100 })
    // 他: 10s早く開始(createdAt -10s) → 目標オフセット = 100 + 10 = 110
    const other = vod({ tabId: 2, createdAtMs: 10_000_000 - 10_000, durationSec: 3600 })

    const [t] = computeTargets(source, [other])
    expect(t.tabId).toBe(2)
    expect(t.targetOffsetSec).toBeCloseTo(110)
    expect(t.inRange).toBe(true)
  })

  it('目標が負(配信開始前)なら範囲外', () => {
    const source = vod({ tabId: 1, createdAtMs: 0, currentTimeSec: 10 })
    // 他は基準より1時間遅く開始 → 目標 = 10 - 3600 < 0
    const other = vod({ tabId: 2, createdAtMs: 3_600_000, durationSec: 3600 })
    const [t] = computeTargets(source, [other])
    expect(t.inRange).toBe(false)
  })

  it('目標がdurationを超えるなら範囲外', () => {
    const source = vod({ tabId: 1, createdAtMs: 0, currentTimeSec: 3600 })
    // 他は基準より1時間早く開始、尺は短い → 目標 = 3600 + 3600 = 7200 > duration(60)
    const other = vod({ tabId: 2, createdAtMs: -3_600_000, durationSec: 60 })
    const [t] = computeTargets(source, [other])
    expect(t.inRange).toBe(false)
  })

  it('境界(offset=0 と offset=duration)は範囲内', () => {
    const source = vod({ tabId: 1, createdAtMs: 0, currentTimeSec: 0 })
    const atStart = vod({ tabId: 2, createdAtMs: 0, durationSec: 100 }) // 目標 0
    const atEnd = vod({ tabId: 3, createdAtMs: -100_000, durationSec: 100 }) // 目標 100
    const targets = computeTargets(source, [atStart, atEnd])
    expect(targets[0].targetOffsetSec).toBeCloseTo(0)
    expect(targets[0].inRange).toBe(true)
    expect(targets[1].targetOffsetSec).toBeCloseTo(100)
    expect(targets[1].inRange).toBe(true)
  })

  it('基準のcreatedAtがnullなら全て範囲外', () => {
    const source = vod({ tabId: 1, createdAtMs: null })
    const other = vod({ tabId: 2, createdAtMs: 0 })
    const [t] = computeTargets(source, [other])
    expect(t.inRange).toBe(false)
  })

  it('対象のcreatedAtがnullなら範囲外', () => {
    const source = vod({ tabId: 1, createdAtMs: 0, currentTimeSec: 10 })
    const other = vod({ tabId: 2, createdAtMs: null })
    const [t] = computeTargets(source, [other])
    expect(t.inRange).toBe(false)
  })
})

describe('formatT', () => {
  it('秒をTwitchの t パラメータ形式に変換する', () => {
    expect(formatT(3723)).toBe('1h2m3s')
    expect(formatT(0)).toBe('0h0m0s')
    expect(formatT(59)).toBe('0h0m59s')
  })
  it('負値は0扱い、端数は切り捨て', () => {
    expect(formatT(-5)).toBe('0h0m0s')
    expect(formatT(90.9)).toBe('0h1m30s')
  })
})

describe('formatClock', () => {
  it('H:MM:SS で表示する', () => {
    expect(formatClock(3723)).toBe('1:02:03')
    expect(formatClock(5)).toBe('0:00:05')
  })
})
