# 画像(BMP)の、下のタブがある帯(高さの90〜95%)の、明るい点の割合を整数の%で出す。
# iPhone 版の組み立て確認(.github/workflows/ios-check.yml)で、最初の画面が本当に出たかを見分けるのに使う。
# 画面全体の明るさで見ると、最初の画面の中身を変えただけで合格ラインを割ってしまう(18%→13%になった)。
# タブの帯なら、最初の画面は11〜12%、真っ黒と起動画面のロゴだけは0%、真っ白は100%。
import struct
import sys

b = open(sys.argv[1], 'rb').read()
start, = struct.unpack_from('<I', b, 10)
w, h = struct.unpack_from('<ii', b, 18)
size = struct.unpack_from('<H', b, 28)[0] // 8
row = (w * size + 3) // 4 * 4
high = abs(h)
lit = total = 0
for y in range(high * 90 // 100, high * 95 // 100):
    r = high - 1 - y if h > 0 else y  # 高さが正の数のときは、下の行から順に入っている
    for x in range(w):
        p = start + r * row + x * size
        total += 1
        lit += max(b[p:p + 3]) > 90
print(lit * 100 // total)
