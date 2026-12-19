# dng2raf

Lightroom でノイズ除去した写真を、富士フイルムのカメラが読める RAF に戻すツールです。
できた RAF は X RAW STUDIO（カメラ本体の画像処理エンジン）で現像できるので、ノイズ除去の効果を持ったまま純正のフィルムシミュレーションをかけ直せます。

- ブラウザだけで動きます。ファイルはどこにもアップロードされません。
- `index.html` 1 ファイルで完結しています（JPEG XL デコーダーを内蔵）。ダブルクリックで開けば、オフラインでも使えます。
- RAF を読み込むと、機種・撮影設定（フィルムシミュレーション、WB など）・ファイル構造を一覧表示します。シリアル番号はクリックするまで表示しません。

## 使い方

1. カメラの RAW 記録方式を **非圧縮** にして撮影する（可逆圧縮 RAF は未対応）。
2. Lightroom Classic で RAF を読み込み、**「強化」→「ノイズ除去」** だけをかけて DNG を作る（スーパー解像度はオフ）。
3. `index.html` を開き、元の RAF と DNG を入れて「変換する」を押す。
4. 保存された `〇〇_LRdenoise.RAF` を X RAW STUDIO で現像する。X RAW STUDIO 側の NR は −4 がお勧めです。

## 対応状況

| 項目 | 状況 |
|---|---|
| カメラ | X-T30 III で確認（他機種は未確認。機種名が違うと警告を出します） |
| RAF | 非圧縮のみ |
| DNG | Lightroom Classic 16.1 の「強化」→「ノイズ除去」で作ったもの |
| 確認した現像環境 | X RAW STUDIO（フィルムシミュレーション変更・JPEG 書き出し） |

## しくみ

Lightroom のノイズ除去 DNG には、元のセンサーデータ（X-Trans モザイク）がそのまま入っています。それとは別に、Adobe 独自のデータ領域（タグ 52541/52542 が指す領域）に、ノイズ除去後のフルサイズ画像が入っています（6240×4160、カメラ固有 RGB、16bit、JPEG XL 圧縮）。

dng2raf は次の手順で RAF を作ります。

1. 独自領域の JPEG XL タイルを展開する（libjxl 互換の結果が必要なため、icodec を使用）。
2. ノイズ除去画像の値をセンサー値（DN）に換算する。カーブの形は共通で、色ごとの倍率とオフセットは写真ごとに異なります。そのため、DNG に同梱されている元のモザイクと 12×12 画素のブロック平均で突き合わせ、写真ごとに最小二乗で求めています。
3. X-Trans 配列に従って各画素から 1 色を取り出し、元 RAF の有効範囲だけを差し替える。周辺の遮光部、白飛び画素（≥16000）、メタデータはすべて元のままです。

RAF の構造について分かったことは [docs/format-notes.md](docs/format-notes.md) にまとめています。

## 開発

```sh
npm ci            # icodec（JPEG XL デコーダー）を取得
python3 build.py  # src/ から index.html を生成
```

- `src/core.js`: RAF・DNG の解析、換算、差し替え、ZIP 作成（DOM 非依存。Node 18 以降でも動作）
- `src/template.html`: 画面
- `tools/`: 検証に使った Python スクリプト（`numpy`、`rawpy`、`tifffile`、`imagecodecs` が必要）
  - `raf_dump.py`: RAF の構造を表示
  - `raf_to_uncompressed.py`: 可逆圧縮 RAF を非圧縮 RAF に書き直す
  - `raf_inject_denoise.py`: Python 版の変換（`curve_shape.npy` を使用）

## 注意

- 富士フイルム、Adobe とは関係のない非公式ツールです。ファイル形式は公開情報と実ファイルの解析に基づいていて、将来のカメラファームウェアや Lightroom の更新で使えなくなる可能性があります。
- 元のファイルは書き換えません。結果は新しいファイルとして保存されます。

## ライセンス

[MIT License](LICENSE)。`index.html` に同梱している JPEG XL デコーダー（icodec / libjxl ほか）のライセンスは [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) を参照してください。
