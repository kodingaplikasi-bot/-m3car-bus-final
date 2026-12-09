import { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, ImageUp, StopCircle, X } from 'lucide-react';

interface QrScannerModalProps {
  open: boolean;
  title?: string;
  subtitle?: string;
  onClose: () => void;
  onDecoded: (payload: string, sourceType: 'camera' | 'upload') => void;
}

export default function QrScannerModal({
  open,
  title = 'Pindai QR Code',
  subtitle = 'Gunakan kamera HP atau unggah gambar QR untuk membaca isi kode secara otomatis.',
  onClose,
  onDecoded,
}: QrScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [error, setError] = useState('');
  const [statusText, setStatusText] = useState('');

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    if (!open) {
      stopCamera();
      setError('');
      setStatusText('');
    }
    return () => {
      stopCamera();
    };
  }, [open, stopCamera]);

  const scanFrame = useCallback(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !streamRef.current) return;

    if (video.readyState === video.HAVE_ENOUGH_DATA) {
      canvas.width = video.videoWidth || 640;
      canvas.height = video.videoHeight || 480;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imgData.data, imgData.width, imgData.height, {
          inversionAttempts: 'attemptBoth',
        });
        if (code && code.data) {
          stopCamera();
          onDecoded(code.data, 'camera');
          return;
        }
      }
    }
    rafRef.current = requestAnimationFrame(scanFrame);
  }, [onDecoded, stopCamera]);

  const startCamera = async () => {
    setError('');
    setStatusText('Meminta izin kamera...');
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Browser atau perangkat ini tidak mendukung akses kamera langsung. Gunakan Unggah Gambar QR.');
      setStatusText('');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      setStatusText('Arahkan kamera ke QR Code...');
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      rafRef.current = requestAnimationFrame(scanFrame);
    } catch {
      setError('Akses kamera ditolak atau kamera tidak tersedia. Pastikan izin kamera aktif atau unggah gambar QR.');
      setStatusText('');
      stopCamera();
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError('');
    setStatusText('Membaca gambar QR...');
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Gagal membaca file'));
        reader.readAsDataURL(file);
      });

      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Format gambar tidak valid'));
        el.src = dataUrl;
      });

      const canvas = canvasRef.current || document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        setError('Gagal memproses kanvas gambar.');
        setStatusText('');
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: 'attemptBoth',
      });
      if (!decoded || !decoded.data) {
        setError('QR Code tidak terdeteksi pada gambar tersebut. Pastikan gambar QR jelas dan tidak terpotong.');
        setStatusText('');
        return;
      }
      stopCamera();
      setStatusText('');
      onDecoded(decoded.data, 'upload');
    } catch {
      setError('Gagal memproses file gambar QR.');
      setStatusText('');
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#111827] text-slate-100 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-white/10 bg-[#0F172A] px-5 py-4">
          <div>
            <h2 className="font-display text-base font-bold text-white">{title}</h2>
            <p className="text-xs text-slate-400">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-800 text-slate-300 hover:text-white"
            aria-label="Tutup pemindai QR"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="relative overflow-hidden rounded-xl border border-white/10 bg-black aspect-[4/3] flex items-center justify-center">
            <video
              ref={videoRef}
              playsInline
              muted
              className={`h-full w-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
            />
            {!cameraActive && (
              <div className="p-6 text-center space-y-2">
                <Camera className="mx-auto h-10 w-10 text-slate-500" />
                <p className="text-xs text-slate-400">
                  Tekan <strong className="text-white">Mulai Kamera</strong> untuk scan langsung atau pilih file gambar QR.
                </p>
              </div>
            )}
            <canvas ref={canvasRef} className="hidden" />
          </div>

          {statusText && <p className="text-center text-xs text-orange-300">{statusText}</p>}

          {error && (
            <p role="alert" className="rounded-xl border border-red-500/40 bg-red-950/60 px-3.5 py-2.5 text-xs text-red-200">
              {error}
            </p>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            {!cameraActive ? (
              <button
                type="button"
                onClick={startCamera}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-orange-500 px-3 text-xs font-bold text-slate-950 hover:bg-orange-400"
              >
                <Camera className="h-4 w-4" />
                <span>Mulai Kamera</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={stopCamera}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-red-600 px-3 text-xs font-bold text-white hover:bg-red-500"
              >
                <StopCircle className="h-4 w-4" />
                <span>Hentikan Kamera</span>
              </button>
            )}

            <label className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/15 bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-700">
              <ImageUp className="h-4 w-4 text-orange-400" />
              <span>Unggah Gambar QR</span>
              <input
                type="file"
                accept="image/*"
                onChange={handleImageUpload}
                className="hidden"
              />
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}
