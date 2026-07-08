/**
 * popup ↔ content script 間で共有する型と、同期計算の純粋ロジック。
 */

/** content scriptが報告する1つのVOD/liveタブの状態 */
export interface VodState {
  tabId: number
  videoId: string
  title: string
  channel: string
  /**
   * オフセット0の実時刻を表す基準時刻(UTC ms)。
   * createdAtMs + currentTimeSec*1000 が現在フレームの実時刻になる。
   * - VOD: 録画開始の実時刻(createdAt)。取得失敗時は null。
   * - live: 配信開始の実時刻(stream.createdAt)。取得失敗時のみ壁時計で合成
   *   (= now - ライブ先端*1000)。
   */
  createdAtMs: number | null
  /** 先頭(オフセット0)からの現在の再生位置(秒) */
  currentTimeSec: number
  /** 再生可能範囲の総尺(秒)。live では seekable の先端(DVRウィンドウ長) */
  durationSec: number
  /** live配信ページか(twitch.tv/{login}) */
  isLive: boolean
  /** live のとき、ライブ先端付近を視聴中か(= リアルタイム視聴中) */
  atLive: boolean
}

// ---- メッセージ型 --------------------------------------------------------

export interface GetStateRequest {
  type: 'GET_STATE'
}

export interface GetStateResponse {
  ok: boolean
  /** ok=false のとき理由 */
  error?: string
  /** VODでもlive配信でもないTwitchページ(一覧から除外すべき) */
  notApplicable?: boolean
  state?: VodState
}

export interface SeekRequest {
  type: 'SEEK'
  targetOffsetSec: number
}

export interface SeekResponse {
  ok: boolean
  /** 直接シークが検証に失敗し、popup側でのリロードが必要 */
  needsReload?: boolean
  /** 先端追従中のliveで自動の過去(DVR)モード移行に失敗し、手動シークが必要 */
  liveNeedsManualSeek?: boolean
  error?: string
}

export type ContentRequest = GetStateRequest | SeekRequest

// ---- 同期計算 ------------------------------------------------------------

export interface SyncTarget {
  tabId: number
  /** このVODで合わせるべきオフセット(秒)。inRange=false のときは範囲外の生値 */
  targetOffsetSec: number
  /** 目標実時刻がこのVODの配信枠(0..duration)に収まるか */
  inRange: boolean
}

/**
 * 基準VODの現在の実時刻に、他の各VODを合わせるための目標オフセットを計算する。
 *
 * 実時刻 = createdAtMs + currentTimeSec*1000
 * 目標オフセット = (基準の実時刻 - そのVODのcreatedAtMs) / 1000
 *
 * createdAtMs が未取得(null)のVODは常に inRange=false 扱い。
 */
export function computeTargets(source: VodState, others: VodState[]): SyncTarget[] {
  if (source.createdAtMs == null) {
    // 基準の実時刻が不明なら同期不能。全て範囲外扱い。
    return others.map((v) => ({ tabId: v.tabId, targetOffsetSec: 0, inRange: false }))
  }
  const liveTimeMs = source.createdAtMs + source.currentTimeSec * 1000
  return others.map((v) => {
    if (v.createdAtMs == null) {
      return { tabId: v.tabId, targetOffsetSec: 0, inRange: false }
    }
    const targetOffsetSec = (liveTimeMs - v.createdAtMs) / 1000
    const inRange = targetOffsetSec >= 0 && targetOffsetSec <= v.durationSec
    return { tabId: v.tabId, targetOffsetSec, inRange }
  })
}

/** 秒 → Twitch URLの ?t= 形式(例 3723 → "1h2m3s") */
export function formatT(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  return `${h}h${m}m${sec}s`
}

/** 秒 → "H:MM:SS" 表示 */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${h}:${pad(m)}:${pad(sec)}`
}

/**
 * VODの現在フレームの実時刻(ローカルタイム表示)。createdAt未取得なら null。
 */
export function liveClockLabel(state: VodState): string | null {
  if (state.createdAtMs == null) return null
  const d = new Date(state.createdAtMs + state.currentTimeSec * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}
