// 添付する写真を送る前に縮める（スマホの写真は数MBあるので、長い辺 1800px・JPEG にする）。
// 画像以外（PDF）や、縮めなくても小さいものはそのまま。読めない画像（壊れている・HEIC を読めないブラウザなど）は null
export async function shrinkImage(f: File, maxPx = 1800, quality = 0.82): Promise<File | null> {
  if (!f.type.startsWith('image/') || f.type === 'image/gif') return f;
  let bmp: ImageBitmap;
  try { bmp = await createImageBitmap(f, { imageOrientation: 'from-image' } as ImageBitmapOptions); } catch { return null; }
  try {
    const r = Math.min(1, maxPx / Math.max(bmp.width, bmp.height));
    if (r === 1 && f.size < 1_200_000 && f.type !== 'image/heic') { bmp.close(); return f; }
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * r); c.height = Math.round(bmp.height * r);
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); // 透明な部分は白に
    g.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', quality));
    if (!blob || blob.size >= f.size) return f;
    return new File([blob], f.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch { return f; }
}
