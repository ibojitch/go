# IBOJITCH PORTAL

ゲーム・音楽・開発ツールへの入口: <https://ibojitch.github.io/go/>

## カタログ更新

Node.js 22 以上。npm install は不要。リポジトリのルートで実行する。

```sh
# 未掲載の公開リポジトリ候補、掲載済みリンク、HTMLとの整合性を確認
node tools/catalog.mjs --check

# 公開ページと確認できた1件だけを掲載（名前と表示文は例）
node tools/catalog.mjs --apply --add new-game "遊ぶ" "新しいゲーム" "ブラウザで遊べるアクション"

# 名前・分類・説明の変更や掲載取り下げは tools/catalog.json を編集後に再生成
node tools/catalog.mjs --apply

# テストと公開前確認
node --test tools/catalog.test.mjs
node tools/catalog.mjs --check
git diff --check
git diff -- index.html tools/catalog.json
```

分類は「遊ぶ」「聴く」「ツール」。`tools/catalog.json` が掲載許可リストで、各リンクは `https://ibojitch.github.io/<リポジトリ名>/`。それ以外のURLは扱わない。公開リポジトリの一覧取得は認証不要。候補は掲載されず、非公開リポジトリも一覧に入らない。掲載項目は所有者・公開状態と、PagesのHTML応答を変更前に検証する。

`--check` は書き込みなし。通信失敗、リンク切れ、公開状態を確認できない場合などは終了コード1。プロキシ必須の環境では、対応するNode.jsで `NODE_USE_ENV_PROXY=1` を設定する。`--apply` は作業ツリーのJSONとHTMLだけを更新し、Gitのコミットやpushは行わない。差分をレビューし、テストが通ってから認証済みの環境でpushする。GitHub Pagesは `main` のルートから配信する。
