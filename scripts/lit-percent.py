# 画像(BMP)の、明るい点の割合を整数の%で出す。時計のある上と、タブのある下は数えない。
# iPhone 版の組み立て確認(.github/workflows/ios-check.yml)で、画面が本当に出たかを見分けるのに使う
import struct
import sys

b = open(sys.argv[1], 'rb').read()
start, = struct.unpack_from('<I', b, 10)
w, h = struct.unpack_from('<ii', b, 18)
size = struct.unpack_from('<H', b, 28)[0] // 8
row = (w * size + 3) // 4 * 4
lit = total = 0
for y in range(abs(h) * 15 // 100, abs(h) * 85 // 100):
    for x in range(w):
        p = start + y * row + x * size
        total += 1
        lit += max(b[p:p + 3]) > 90
print(lit * 100 // total)
