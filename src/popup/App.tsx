import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  computeTargets,
  formatClock,
  liveClockLabel,
  type VodState,
} from '../shared/messages'
import {
  applySeek,
  collectVodRows,
  loadSourceTabId,
  saveSourceTabId,
  type VodRow,
} from './vodTabs'

/** 同期実行後の各VODの結果 */
type SyncOutcome =
  | { kind: 'synced'; method: 'direct' | 'reload' }
  | { kind: 'out-of-range' }
  | { kind: 'failed' }

export function App() {
  const [rows, setRows] = useState<VodRow[]>([])
  const [loading, setLoading] = useState(true)
  const [sourceTabId, setSourceTabId] = useState<number | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [outcomes, setOutcomes] = useState<Record<number, SyncOutcome>>({})

  const refresh = useCallback(async () => {
    setLoading(true)
    setOutcomes({})
    const [next, stored] = await Promise.all([collectVodRows(), loadSourceTabId()])
    setRows(next)
    setLoading(false)
    // 現在の選択(なければ前回保存した選択)を、まだ有効なタブなら復元する。
    // 該当タブが消えていれば選択解除。
    setSourceTabId((prev) => {
      const candidate = prev ?? stored
      return candidate != null && next.some((r) => r.tabId === candidate && r.state)
        ? candidate
        : null
    })
  }, [])

  /** 基準VODを選択し、選択状態を永続化する */
  const selectSource = useCallback((tabId: number) => {
    setSourceTabId(tabId)
    saveSourceTabId(tabId)
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // state取得に成功したVODのみ同期対象になり得る
  const validStates = useMemo(
    () => rows.filter((r): r is VodRow & { state: VodState } => r.state !== null),
    [rows]
  )

  const canSync = sourceTabId != null && validStates.length >= 2 && !syncing

  const onSync = useCallback(async () => {
    if (sourceTabId == null) return
    const source = validStates.find((r) => r.tabId === sourceTabId)?.state
    if (!source) return

    setSyncing(true)
    const others = validStates.filter((r) => r.tabId !== sourceTabId)
    const targets = computeTargets(
      source,
      others.map((r) => r.state)
    )

    const next: Record<number, SyncOutcome> = {}
    await Promise.all(
      targets.map(async (t) => {
        const row = others.find((r) => r.tabId === t.tabId)
        if (!row) return
        if (!t.inRange) {
          next[t.tabId] = { kind: 'out-of-range' }
          return
        }
        const method = await applySeek(t.tabId, row.url, t.targetOffsetSec)
        next[t.tabId] =
          method === 'failed'
            ? { kind: 'failed' }
            : { kind: 'synced', method }
      })
    )
    setOutcomes(next)
    setSyncing(false)
  }, [sourceTabId, validStates])

  return (
    <div className="app">
      <header className="app__header">
        <h1>Twitch VOD Sync</h1>
        <button className="btn-icon" onClick={refresh} disabled={loading || syncing} title="再読み込み">
          ⟳
        </button>
      </header>

      {loading ? (
        <p className="msg">VODタブを検索中…</p>
      ) : rows.length === 0 ? (
        <p className="msg">
          開いているTwitch VOD (twitch.tv/videos/…) が見つかりません。VODを別タブで開いてから再読み込みしてください。
        </p>
      ) : (
        <ul className="vod-list">
          {rows.map((row) => (
            <VodItem
              key={row.tabId}
              row={row}
              selected={sourceTabId === row.tabId}
              onSelect={() => row.state && selectSource(row.tabId)}
              outcome={outcomes[row.tabId]}
            />
          ))}
        </ul>
      )}

      <footer className="app__footer">
        {validStates.length >= 2 && sourceTabId == null && (
          <p className="hint">基準にするVODを選択してください。</p>
        )}
        <button className="btn-primary" onClick={onSync} disabled={!canSync}>
          {syncing ? '同期中…' : '時刻を同期'}
        </button>
      </footer>
    </div>
  )
}

function VodItem({
  row,
  selected,
  onSelect,
  outcome,
}: {
  row: VodRow
  selected: boolean
  onSelect: () => void
  outcome?: SyncOutcome
}) {
  const state = row.state
  if (!state) {
    return (
      <li className="vod-item vod-item--error">
        <div className="vod-item__title">読み込めないタブ</div>
        <div className="vod-item__sub">{row.error}</div>
      </li>
    )
  }

  const clock = liveClockLabel(state)
  return (
    <li className={`vod-item${selected ? ' vod-item--selected' : ''}`}>
      <label className="vod-item__main">
        <input
          type="radio"
          name="source"
          checked={selected}
          onChange={onSelect}
        />
        <div className="vod-item__body">
          <div className="vod-item__title">{state.channel || '(配信者不明)'}</div>
          <div className="vod-item__sub" title={state.title}>{state.title}</div>
          <div className="vod-item__meta">
            <span>位置 {formatClock(state.currentTimeSec)}</span>
            {clock ? (
              <span>実時刻 {clock}</span>
            ) : (
              <span className="warn">配信開始時刻の取得に失敗(同期不可)</span>
            )}
          </div>
        </div>
      </label>
      {outcome && <OutcomeBadge outcome={outcome} />}
    </li>
  )
}

function OutcomeBadge({ outcome }: { outcome: SyncOutcome }) {
  if (outcome.kind === 'out-of-range') {
    return <div className="badge badge--error">この時刻は配信枠外です</div>
  }
  if (outcome.kind === 'failed') {
    return <div className="badge badge--error">同期に失敗しました</div>
  }
  return (
    <div className="badge badge--ok">
      同期しました{outcome.method === 'reload' ? '(リロード)' : ''}
    </div>
  )
}
