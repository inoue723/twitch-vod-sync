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
