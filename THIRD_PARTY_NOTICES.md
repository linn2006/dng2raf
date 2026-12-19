# Third-party notices

`index.html` には、JPEG XL の展開用に [icodec](https://github.com/Kaciras/icodec) 0.6.0 の JPEG XL デコーダー（WebAssembly）が埋め込まれています。このデコーダーは [libjxl](https://github.com/libjxl/libjxl) v0.11.0 をビルドしたもので、libjxl が依存するライブラリも含みます。

| ソフトウェア | ライセンス |
|---|---|
| icodec | MIT（全文は下記） |
| libjxl | BSD 3-Clause — Copyright (c) the JPEG XL Project Authors. https://github.com/libjxl/libjxl/blob/main/LICENSE |
| Highway | Apache-2.0 / BSD 3-Clause — https://github.com/google/highway |
| Brotli | MIT — https://github.com/google/brotli |
| skcms | BSD 3-Clause — https://skia.googlesource.com/skcms |

## icodec — MIT License

```
Copyright (c) 2024 Kaciras

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
