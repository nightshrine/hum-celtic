# 鼻歌ケルト

鼻歌を 8 小節録ると、調と拍を少しだけ整えて、ケルト音楽の伴奏を付ける、簡易 DAW 風の Web アプリ。
静的な HTML / JS だけで動く（ビルドなし）。録音はブラウザの中だけで処理し、どこにも送らない。

公開 URL: https://nightshrine.github.io/hum-celtic/

## 使い方

1. 曲調を選ぶ（酒場 = 6/8 のジグ、冒険 = 4/4 のリール、ゆったり = 3/4 のエア）
2. メトロノームを 2 小節聞いてから、鼻歌を 8 小節録る（マイクがなければ「デモの鼻歌で試す」）
3. 鼻歌が音符になり、規則で少しだけ整えられる。「元の鼻歌」と「整えた後」を聞き比べられる
4. 伴奏が付く（曲の形は AABB）。ピアノロールでメロディを、和音の欄で和音を手直しする

B パートは、録らなければ A から自動で作る（終わりの 2 小節以外を高い音域へ移す）。

## 手元で動かす

マイクは https か localhost でしか使えないので、ファイルを直接開かずにサーバーを立てる。

```sh
cd site
python3 -m http.server 8791 --bind 127.0.0.1
# http://127.0.0.1:8791/ を開く
```

## 構成

```
site/                 そのまま GitHub Pages に公開されるフォルダ
  index.html
  css/style.css
  js/
    styles.js         曲調の設定データ（拍子・調と旋法・和音の規則・楽器・伴奏のパターン）
    theory.js         音階・度数・和音の計算
    transcribe.js     鼻歌の波形 → 音符（pitchy で音程を測る）
    refine.js         音符の微調整（下の「微調整の規則」）
    arrange.js        和音選び・B パート作り・全トラックの音並べ
    engine.js         Tone.js の Sampler と Transport で鳴らす
    recorder.js       メトロノームを鳴らしながら録る
    recorder-worklet.js  マイクの波形を時刻つきで受け取る AudioWorklet
    pianoroll.js      ピアノロール
    demo.js           デモの鼻歌（わざと崩した合成音）
    app.js            画面と各部品の配線
  samples/            音源（各楽器、数音ずつ）
  vendor/             Tone.js 14.7.77、pitchy 4.1.0、fft.js 4.0.4
tools/test_pipeline.mjs  採譜 → 微調整 → 伴奏 の通し確認（node で動く）
```

## 曲調を足す

`site/js/styles.js` の `STYLES` に 1 つ書き足す。プログラム側は変えなくてよい。

- `meter` … 拍子（1 小節・1 拍のステップ数。1 ステップ = 8 分音符）
- `keys` … 選べる調と旋法。新しい旋法を使うなら `theory.js` の `MODES` と、`styles.js` の `HARMONY`（使う和音・定番の進行・終わり方）にも足す
- `tracks` … トラックごとの楽器と伴奏のパターン。音は「和音の根音と 5 度だけを積んだはしご」の番号で書くので、3 度は入らない
- `form` … 曲の形（どのパートをどの順に鳴らし、どのトラックを休ませるか）
- `demo` … デモの鼻歌の旋律

新しい楽器は `INSTRUMENTS` に、読み込む音のファイルと一緒に足す。

## 微調整の規則（`refine.js`）

鼻歌をそのまま書くのではなく、意図を推して少しだけ整える。メロディの上がり下がりの形と、リズムの骨組みは変えない。

1. 歌い出しのずり上がりで 2 つに割れた音を 1 つにまとめる（語尾の下がり、音から音へ移る途中のかけらも同じ）
2. 全体の音程のずれ（少し高い・低い）を取る
3. 1 音だけオクターブ飛んだ音を戻す
4. 全体を移調して、選んだ調・旋法と楽器の音域に合わせる（どの高さで歌ってもよい）
5. 各音を音階の音に寄せる。隣の音との上下関係が変わらない組み合わせを選ぶ
6. 全体の遅れ・走りを取ってから、音の頭を 8 分音符の格子に揃える

## 確認

```sh
node tools/test_pipeline.mjs
```

デモの鼻歌（調が違う・少し高い・拍から遅れる・歌い出しがずり上がる）を全部の曲調と調で通し、元の旋律に戻ること、伴奏に 3 度が入らないこと、規則ごとの動きを確かめる。

## 音源とライブラリ

| 何 | 使っている所 | ライセンス |
|---|---|---|
| [VCSL](https://github.com/sgossner/VCSL)（Versilian Community Sample Library） | フォーク・ハープ、フレーム・ドラム | CC0 1.0 |
| [FluidR3_GM](https://github.com/gleitz/midi-js-soundfonts)（Frank Wen。gleitz/midi-js-soundfonts の MP3） | whistle、fiddle、acoustic_guitar_nylon、acoustic_bass | CC BY 3.0 |
| [Tone.js](https://tonejs.github.io/) | 音の再生 | MIT |
| [pitchy](https://github.com/ianprime0509/pitchy) / [fft.js](https://github.com/indutny/fft.js) | 音程の検出 | MIT |

VCSL の WAV は、モノラルの MP3 に変換し、長さを切り、音量をそろえてある。Spitfire LABS の音源は使っていない。

## デプロイ

`main` に入ると、GitHub Actions（`.github/workflows/deploy.yml`）が `site/` を GitHub Pages に公開する。
直すときは feature ブランチ → PR → `main`。
