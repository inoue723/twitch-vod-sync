# Twitch VOD Sync

複数のTwitchのVOD(アーカイブ)を、**live配信時の同じ実時刻**で並べて再生するChrome拡張機能。esportsの大会をあとから複数配信者視点で見直すときに、live観戦に近いマルチビュー体験を再現します。

## 仕組み

各VODは録画開始の実時刻 `createdAt` を持ちます(Twitch内部GraphQL APIから取得、認証不要)。
プレイヤーの再生位置 `currentTime`(秒)と合わせると各フレームの実時刻がわかります:

```
実時刻 = createdAt + currentTime
```

基準VODを1つ選ぶと、他のVODを同じ実時刻へシークします。目標の実時刻がそのVODの配信枠(0〜総尺)に無い場合は「配信枠外」として表示し、枠内のVODだけ同期します。

シークはまず `video.currentTime` への直接代入を試み、Twitchプレイヤーの独自制御で反映されなかった場合は `?t=` 付きURLでタブをリロードして合わせます。

### live配信対応

VOD (`twitch.tv/videos/…`) に加え、live配信ページ (`twitch.tv/{ユーザー名}`) も同期対象にできます。
過去へシークして視聴しているときは `video.currentTime` が配信開始からの絶対経過秒になるため、
配信開始の実時刻 `stream.createdAt` を使い、VODと同じ `実時刻 = createdAt + currentTime` で同期します。

- ライブ先端追従中か過去シーク中かは `video.duration` の有限性で判定します。Twitch(IVS)は先端追従中
  `duration=Infinity`・`seekable.end` がセンチネル(2³⁰)・`currentTime` がセッション相対の小さい値を返し、
  過去へシークするとこれらが配信開始基準の実値に切り替わるためです。
- **liveをリアルタイム視聴中(ライブ先端付近)は、そのタブを基準にした同期は無効**で、実時刻も表示しません
  (先端追従中は `currentTime` がセッション相対で実時刻が定まらないため)。過去へシークすると、その時刻を基準に他タブを同期できます。
- liveタブを同期先にする場合はプレイヤー内で直接シークします(チャンネルURLは `?t=` リロードで時刻指定できないため、リロードfallbackはしません)。
- **ライブ先端追従中のliveを同期先にする場合**、先端追従中は `currentTime` がセッション相対で、絶対秒を代入すると
  未来へ飛んで無限ロードになります。そのため content script が Twitch の巻き戻しショートカット(←)を合成イベントで送って
  自動的に過去(DVR)モードへ移行させ、`duration` が実値化(=移行成功)を確認してから絶対秒でシークします。
  合成イベントが効かない環境では移行できず、その場合は「手動で少し過去へシークして再実行」を促します(無限ロードは起きません)。

## 開発

パッケージマネージャは **pnpm**。

```bash
pnpm install
pnpm dev      # Vite HMR(開発)
pnpm build    # 型チェック + 本番ビルド → dist/
pnpm test     # Vitest(同期計算ロジックの単体テスト)
```

## インストール(開発版)

1. `pnpm build` で `dist/` を生成
2. Chromeで `chrome://extensions` を開き「デベロッパーモード」を有効化
3. 「パッケージ化されていない拡張機能を読み込む」で `dist/` を選択

## 使い方

1. 同期したいTwitch VOD (`twitch.tv/videos/…`) を複数のタブで開く
2. 拡張アイコンをクリックしてポップアップを開く
3. 一覧から基準にするVODを選び「時刻を同期」を押す

> 拡張を導入する前から開いていたVODタブは、一度リロードするとポップアップに表示されます。

## 構成

- `src/content/index.ts` — VODページに注入。再生位置報告 / メタ取得 / シーク
- `src/popup/` — React製のポップアップUI(タブ列挙・一覧・同期実行)
- `src/shared/messages.ts` — 共有型と同期計算の純粋ロジック(`computeTargets` ほか)
- `manifest.config.ts` — MV3マニフェスト定義(@crxjs/vite-plugin)

## 留意点

- Twitch GraphQLは非公式APIのため、公開Client-IDやクエリ形状が将来変わる可能性があります。
- `createdAt` と実際の配信開始には数秒程度のズレがあり得ますが、全VODで同じ基準を使うため相対同期としては一貫します。
