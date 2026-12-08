// APK(안드로이드 앱)로 실행될 때만 쓰는 기능: 파일을 폰 저장소(Documents/GolfCam)에 직접 저장
const Cap = window.Capacitor;
export const isNative = !!Cap?.isNativePlatform?.();
const FS = () => Cap?.Plugins?.Filesystem;
const Share = () => Cap?.Plugins?.Share;

function toB64(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1] || '');
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
}

// path 예: 'GolfCam/20261207_Twin_Doves/clips/001.mp4' → 내 파일 > Documents > GolfCam ...
export async function saveFile(blob, path, onProgress) {
  const fs = FS();
  if (!fs) throw new Error('Filesystem 플러그인 없음');
  const CH = 3 * 1024 * 1024; // 3MB씩 나눠서 저장 (큰 영상도 메모리 부족 없이)
  if (blob.size === 0) {
    await fs.writeFile({ path, data: '', directory: 'DOCUMENTS', recursive: true });
    return path;
  }
  for (let off = 0; off < blob.size; off += CH) {
    const data = await toB64(blob.slice(off, off + CH));
    if (off === 0) await fs.writeFile({ path, data, directory: 'DOCUMENTS', recursive: true });
    else await fs.appendFile({ path, data, directory: 'DOCUMENTS' });
    onProgress?.(Math.min(1, (off + CH) / blob.size));
  }
  return path;
}

export async function shareFile(path, title) {
  const fs = FS();
  const sh = Share();
  if (!fs || !sh) return false;
  const { uri } = await fs.getUri({ path, directory: 'DOCUMENTS' });
  await sh.share({ title, files: [uri], dialogTitle: title });
  return true;
}
