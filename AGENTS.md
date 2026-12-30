# このリポジトリで作業するAI・開発者へ

複数のAI（Claude・dot）が同じ本線を直している。お互いの変更を壊さないための決まり。

## 必ず守ること
1. 始める前に最新の `main` を取り込み、直すファイルの今の中身を読む。覚えている古い版で上書きしない。
2. 頼まれた範囲だけを直す。ついでの書き直しや整形はしない。
3. PR を取り込む前に、次がすべて通ること（GitHub の「検査」でも自動で動く）。
   - `npm run typecheck` ／ `npm test` ／ `npm run test:camera`
4. 公開リポジトリなので、実在の人・取引先の情報、鍵、メールアドレスを入れない。テストは架空の名前で。

## 打刻と顔認証（壊れると全員が打刻できない）
関係するファイル：`src/lib/camera-session.ts`・`use-camera-session.ts`・`face-client.ts`・`face-local.ts`、
`src/components/FaceCapture.tsx`・`FaceStep.tsx`、`src/app/me/punch/PunchPanel.tsx`、`src/app/terminal/FacePass.tsx`・`TerminalBoard.tsx`

- ブラウザの関数（setTimeout など）を、オブジェクトに入れてそのまま呼ばない（`d.setTimeout()` は例外になる）。必ず関数で包む。
  Node のテストでは気づけない。2026-12-29〜30 に、これで全端末のカメラが止まった。
- 顔の判定の後は `fresh()` で即失敗にせず、`settle()` で次の映像を待つ。遅い端末で読み取りが止まるため。
- 顔を登録済みの人は、「出勤」「退勤」を押したら顔を映すだけで記録する（打刻コードも撮影ボタンも不要）。
- 自動の照合は、一致したときだけ記録する。不一致・顔なし・登録し直し・画像ファイルは、打刻はできるが店長の確認待ちにする。
- 顔の特徴（数値）は端末の中だけ。サーバーに送らない。
