<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## iOSの暗号化と輸出コンプライアンス

- iOSの配布ビルドに入る依存ライブラリの追加・更新時は、推移依存と、SDKが実行時に取得するコードも確認する。AppleのOSが提供する暗号化、ハッシュ・署名検証、ライブラリ独自の暗号化を区別し、Appleの輸出コンプライアンス要件への影響をリリース前に記録する。
- `ITSAppUsesNonExemptEncryption` を `false` と申告する前に、署名済みIPAと調査した依存構成を照合し、使用する暗号化がAppleの書類提出免除の条件を満たすことを確認する。判断できない依存がある場合は、提供元の仕様や輸出分類を確認する。
