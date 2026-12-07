// 영상 촬영: 앱 안 카메라(MediaRecorder) 또는 폰 기본 카메라 앱(<input capture>)
const MIMES = [
  'video/mp4;codecs=avc3.640028,mp4a.40.2',
  'video/mp4;codecs=avc3,mp4a.40.2',
  'video/mp4;codecs=avc1.640028,mp4a.40.2',
  'video/mp4;codecs=avc1,mp4a',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
];

export function pickMime() {
  if (!window.MediaRecorder) return null;
  return MIMES.find((m) => MediaRecorder.isTypeSupported(m)) || '';
}
export const extOf = (mime) => (mime && mime.includes('mp4') ? 'mp4' : mime && mime.includes('webm') ? 'webm' : (mime || '').includes('quicktime') ? 'mov' : 'mp4');

export class InAppCamera {
  constructor(video) {
    this.video = video;
    this.stream = null;
    this.rec = null;
  }

  async open({ quality = '1080', orientation = 'portrait', fake = false } = {}) {
    if (this.stream) return;
    const long = quality === '720' ? 1280 : quality === '2160' ? 3840 : 1920;
    const short = Math.round((long * 9) / 16);
    const portrait = orientation === 'portrait';
    if (!fake) {
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: portrait ? short : long }, height: { ideal: portrait ? long : short }, frameRate: { ideal: 60 } },
          audio: true,
        });
      } catch (e) {
        console.warn('카메라 실패', e);
        if (!fake) throw e;
      }
    }
    if (!this.stream) this.stream = fakeStream(portrait);
    this.video.srcObject = this.stream;
    this.video.muted = true;
    await this.video.play().catch(() => {});
  }

  start() {
    const mime = pickMime();
    this.mime = mime || 'video/webm';
    this.chunks = [];
    this.rec = new MediaRecorder(this.stream, { mimeType: mime || undefined, videoBitsPerSecond: 12_000_000, audioBitsPerSecond: 128_000 });
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.rec.start(1000);
    this.t0 = Date.now();
  }

  get recording() {
    return this.rec?.state === 'recording';
  }

  stop() {
    return new Promise((res) => {
      if (!this.rec) return res(null);
      this.rec.onstop = () => {
        const blob = new Blob(this.chunks, { type: this.mime.split(';')[0] });
        this.rec = null;
        res({ blob, mime: blob.type, dur: (Date.now() - this.t0) / 1000 });
      };
      this.rec.stop();
    });
  }

  close() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }
}

// PC 테스트용 가짜 카메라
function fakeStream(portrait) {
  const c = document.createElement('canvas');
  c.width = portrait ? 540 : 960;
  c.height = portrait ? 960 : 540;
  const g = c.getContext('2d');
  let f = 0;
  const draw = () => {
    f++;
    g.fillStyle = '#2f6b3a';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(c.width / 2 + Math.sin(f / 15) * 120, c.height * 0.7 - Math.abs(Math.sin(f / 30)) * 300, 18, 0, 7);
    g.fill();
    g.font = '28px sans-serif';
    g.fillText('TEST CAMERA ' + new Date().toLocaleTimeString(), 20, 50);
  };
  const iv = setInterval(draw, 33);
  draw();
  const s = c.captureStream(30);
  s.getTracks()[0].addEventListener('ended', () => clearInterval(iv));
  const origStop = s.getTracks()[0].stop.bind(s.getTracks()[0]);
  s.getTracks()[0].stop = () => { clearInterval(iv); origStop(); };
  return s;
}

// 폰 기본 카메라 앱으로 촬영 (4K/60fps 등 폰 최고 화질)
export function captureNative() {
  return new Promise((res) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'video/*';
    inp.capture = 'environment';
    inp.onchange = () => {
      const f = inp.files?.[0];
      res(f ? { blob: f, mime: f.type || 'video/mp4', dur: null } : null);
    };
    // 취소 감지
    window.addEventListener('focus', () => setTimeout(() => { if (!inp.files?.length) res(null); }, 1500), { once: true });
    inp.click();
  });
}
