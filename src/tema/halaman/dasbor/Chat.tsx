'use client';
// Chat AI: tampilan rapi dengan riwayat multi-sesi, pilih model, mode diskusi, lampiran teks,
// instruksi sistem, streaming, berhenti, buat ulang, salin, dan unduh. MILIK ANDA.
import type { ChatMessage, Customer, Model } from '@bangunweb/toko';
import Link from 'next/link';
import { type ChangeEvent, type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { bacaLog, kirimChat, lupakanKunciChat, siapkanKunciChat, simpanLog } from '@/inti/chat';
import { angka, ringkas, rupiah, waktuRelatif } from '@/inti/format';
import { dibatalkan, pesanGalat } from '@/inti/galat';
import { useMuat } from '@/inti/hooks';
import { renderMarkdown } from '@/inti/markdown';
import { useSesi } from '@/inti/sesi';
import { t } from '@/inti/teks';
import { Ikon, type NamaIkon } from '../../ikon';
import { KotakGalat, Memuat, TombolSalin } from '../../Komponen';
import { Dialog, useToast } from '../../Toast';

const BATAS_RIWAYAT = 20;
const MAKS_SESI = 30;
const MAKS_LAMPIRAN = 3;
const MAKS_UKURAN_FILE = 100 * 1024; // 100 KB per file teks/kode
const EKSTENSI_TEKS = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx',
  'py', 'html', 'htm', 'css', 'scss', 'sql', 'xml', 'yaml', 'yml', 'log', 'ini', 'toml',
  'sh', 'bash', 'php', 'go', 'java', 'c', 'h', 'cpp', 'rs', 'rb', 'swift', 'kt',
]);

interface LampiranItem {
  id: string;
  nama: string;
  ukuran: number;
  isi: string;
}

interface LampiranMeta {
  nama: string;
  ukuran: number;
}

interface PesanChat {
  role: 'user' | 'assistant';
  content: string;
  tampil?: string;
  lampiran?: LampiranMeta[];
  modelNama?: string;
  waktu?: string;
}

interface SesiChat {
  id: string;
  judul: string;
  diperbarui: string;
  model?: string;
  mode: string;
  sistem: string;
  pesan: PesanChat[];
}

interface ModeChat {
  id: string;
  label: string;
  deskripsi: string;
  instruksi: string;
}

const DAFTAR_MODE: ModeChat[] = [
  {
    id: 'diskusi',
    label: 'Diskusi',
    deskripsi: 'Santai & seimbang untuk berbagai topik',
    instruksi: '',
  },
  {
    id: 'ringkas',
    label: 'Ringkas',
    deskripsi: 'Padat, poin-poin, langsung ke inti',
    instruksi:
      'Jawab secara ringkas, padat, dan langsung ke inti dengan bahasa yang mudah dipahami. Gunakan poin-poin bila membantu.',
  },
  {
    id: 'koding',
    label: 'Koding',
    deskripsi: 'Fokus kode rapi, akurat & siap pakai',
    instruksi:
      'Berperan sebagai software engineer berpengalaman. Berikan kode yang rapi, akurat, siap pakai, serta penjelasan singkat langkah pentingnya.',
  },
  {
    id: 'konten',
    label: 'Konten',
    deskripsi: 'Caption, skrip & copywriting natural',
    instruksi:
      'Berperan sebagai penulis konten kreatif berbahasa Indonesia. Buat hasil yang menarik, natural, tidak kaku, dan siap dipakai.',
  },
  {
    id: 'belajar',
    label: 'Belajar',
    deskripsi: 'Bertahap dengan contoh sederhana',
    instruksi:
      'Berperan sebagai tutor yang sabar. Jelaskan bertahap dari dasar menggunakan bahasa sederhana, analogi nyata, dan contoh.',
  },
];

const SARAN_AWAL: { judul: string; isi: string; prompt: string }[] = [
  {
    judul: 'Jelaskan konsep',
    isi: 'Apa itu API, dengan contoh sederhana',
    prompt: 'Jelaskan apa itu API dengan bahasa sederhana dan berikan contoh sehari-hari.',
  },
  {
    judul: 'Tulis kode',
    isi: 'Fungsi format Rupiah di JavaScript',
    prompt: 'Buatkan fungsi JavaScript untuk memformat angka menjadi Rupiah yang rapi beserta contoh penggunaannya.',
  },
  {
    judul: 'Pakai API',
    isi: 'Skrip Python streaming chat',
    prompt: 'Buatkan contoh skrip Python untuk streaming chat menggunakan library OpenAI yang kompatibel.',
  },
  {
    judul: 'Tulis konten',
    isi: '3 caption promosi toko online',
    prompt: 'Buatkan 3 ide caption promosi toko online yang menarik, singkat, dan natural untuk media sosial.',
  },
];

const MENU_DASBOR_CEPAT: [string, string, NamaIkon][] = [
  ['/dasbor', 'dasbor.menu.ringkasan', 'rumah'],
  ['/dasbor/isi-saldo', 'dasbor.menu.isi_saldo', 'isi'],
  ['/dasbor/riwayat', 'dasbor.menu.riwayat', 'riwayat'],
  ['/dasbor/kunci', 'dasbor.menu.kunci', 'kunci'],
  ['/dasbor/pemakaian', 'dasbor.menu.pemakaian', 'grafik'],
  ['/dasbor/akun', 'dasbor.menu.akun', 'pengguna'],
];

function buatIdSesi(): string {
  return `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function buatSesiBaru(model?: string): SesiChat {
  return {
    id: buatIdSesi(),
    judul: 'Obrolan baru',
    diperbarui: new Date().toISOString(),
    model,
    mode: 'diskusi',
    sistem: '',
    pesan: [],
  };
}

function ringkasJudul(teks: string): string {
  const bersih = teks.replace(/\s+/g, ' ').trim();
  if (!bersih) return 'Obrolan baru';
  return bersih.length > 44 ? `${bersih.slice(0, 44)}…` : bersih;
}

function formatUkuran(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
}

function ekstensiFile(nama: string): string {
  const titik = nama.lastIndexOf('.');
  return titik >= 0 ? nama.slice(titik + 1).toLowerCase() : '';
}

function kunciThreads(apiUrl: string, id: number): string {
  // Diawali toko-chat-log: agar otomatis terhapus oleh hapusJejakChat() saat keluar.
  return `toko-chat-log:${apiUrl}:${id}:threads`;
}

function bacaThreads(apiUrl: string, id: number): SesiChat[] {
  try {
    const raw = JSON.parse(localStorage.getItem(kunciThreads(apiUrl, id)) || 'null');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((s) => s && typeof s.id === 'string' && Array.isArray(s.pesan))
      .map((s) => ({
        id: s.id,
        judul: typeof s.judul === 'string' && s.judul.trim() ? s.judul : 'Obrolan baru',
        diperbarui: typeof s.diperbarui === 'string' ? s.diperbarui : new Date().toISOString(),
        model: typeof s.model === 'string' ? s.model : undefined,
        mode: typeof s.mode === 'string' && DAFTAR_MODE.some((m) => m.id === s.mode) ? s.mode : 'diskusi',
        sistem: typeof s.sistem === 'string' ? s.sistem : '',
        pesan: s.pesan.filter(
          (m: PesanChat) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string',
        ),
      }))
      .slice(0, MAKS_SESI);
  } catch {
    return [];
  }
}

function simpanThreads(apiUrl: string, id: number, daftar: SesiChat[]): void {
  try {
    localStorage.setItem(kunciThreads(apiUrl, id), JSON.stringify(daftar.slice(0, MAKS_SESI)));
  } catch {
    // Abaikan bila penyimpanan browser penuh atau diblokir.
  }
}

function gabungPesanDenganLampiran(teks: string, files: LampiranItem[]): string {
  if (!files.length) return teks;
  const blok = files.map((f) => `[Lampiran: ${f.nama}]\n\`\`\`\n${f.isi}\n\`\`\``).join('\n\n');
  return teks ? `${blok}\n\n${teks}` : `Tolong bantu analisis file berikut:\n\n${blok}`;
}

function formatTranskrip(judul: string, pesan: PesanChat[]): string {
  const isi = pesan.map((m) => {
    const label = m.role === 'user' ? '### Anda' : `### ${m.modelNama || 'AI'}`;
    return `${label}\n\n${m.tampil ?? m.content}`;
  });
  return `# ${judul}\n\n${isi.join('\n\n---\n\n')}\n`;
}

function JawabanAI({
  teks,
  modelNama,
  mengalir,
  terakhir,
  sibuk,
  onUlang,
}: {
  teks: string;
  modelNama?: string;
  mengalir?: boolean;
  terakhir?: boolean;
  sibuk?: boolean;
  onUlang?: () => void;
}) {
  return (
    <article className="chat-baris chat-baris-ai">
      <div className="chat-avatar-ai" aria-hidden="true">
        <Ikon nama="chat" kelas="ikon-kecil" />
      </div>
      <div className="chat-ai-badan">
        {modelNama ? <div className="chat-ai-label">{modelNama}</div> : null}
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: renderMarkdown meng-escape semua teks lebih dulu */}
        <div
          className={`md chat-md${mengalir ? ' kursor' : ''}`}
          dangerouslySetInnerHTML={{ __html: renderMarkdown(teks) }}
        />
        {!mengalir ? (
          <div className="chat-ai-aksi">
            <TombolSalin teks={teks} label={t('umum.salin')} kelas="chat-aksi-kecil" />
            {terakhir && onUlang ? (
              <button type="button" className="chat-aksi-kecil" disabled={sibuk} onClick={onUlang}>
                <Ikon nama="segar" kelas="ikon-kecil" />
                <span>Buat ulang</span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </article>
  );
}

export default function Chat() {
  const { toko } = useSesi();
  const { toast } = useToast();
  const { data, galat, muatUlang } = useMuat<[Customer, Model[]]>(
    () => Promise.all([toko.me.get(), toko.store.models({ kind: 'text' })]),
    [toko],
  );

  const [semuaSesi, setSemuaSesi] = useState<SesiChat[]>([]);
  const [sesiAktifId, setSesiAktifId] = useState('');
  const [model, setModel] = useState('');
  const [modeId, setModeId] = useState('diskusi');
  const [sistemKustom, setSistemKustom] = useState('');
  const [masukan, setMasukan] = useState('');
  const [lampiran, setLampiran] = useState<LampiranItem[]>([]);
  const [arus, setArus] = useState<string | null>(null);
  const [galatKirim, setGalatKirim] = useState('');
  const [saldoToken, setSaldoToken] = useState<number | null>(null);

  const [drawerBuka, setDrawerBuka] = useState(false);
  const [menuModelBuka, setMenuModelBuka] = useState(false);
  const [menuOpsiBuka, setMenuOpsiBuka] = useState(false);
  const [menuModeBuka, setMenuModeBuka] = useState(false);
  const [dialogSistemBuka, setDialogSistemBuka] = useState(false);
  const [drafSistem, setDrafSistem] = useState('');
  const [cariModel, setCariModel] = useState('');
  const [dekatBawah, setDekatBawah] = useState(true);

  const henti = useRef<AbortController | null>(null);
  const kunci = useRef<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const modelWrapRef = useRef<HTMLDivElement>(null);
  const opsiWrapRef = useRef<HTMLDivElement>(null);
  const modeWrapRef = useRef<HTMLDivElement>(null);
  const sudahInisialisasi = useRef<number | null>(null);

  const p = data?.[0];
  const bisa = useMemo(
    () => (data?.[1] || []).filter((m) => !m.requires_purchase || p?.has_purchased),
    [data, p?.has_purchased],
  );
  const sesiAktif = useMemo(
    () => semuaSesi.find((s) => s.id === sesiAktifId) || semuaSesi[0] || null,
    [semuaSesi, sesiAktifId],
  );
  const log = useMemo(() => sesiAktif?.pesan || [], [sesiAktif]);
  const modelAktif = useMemo(
    () => bisa.find((m) => m.id === model) || bisa[0] || null,
    [bisa, model],
  );
  const modeAktif = useMemo(
    () => DAFTAR_MODE.find((m) => m.id === modeId) || DAFTAR_MODE[0],
    [modeId],
  );
  const modelTerfilter = useMemo(() => {
    const q = cariModel.trim().toLowerCase();
    if (!q) return bisa;
    return bisa.filter((m) => `${m.name} ${m.id} ${m.family || ''}`.toLowerCase().includes(q));
  }, [bisa, cariModel]);

  const indeksUserTerakhir = useMemo(() => {
    for (let i = log.length - 1; i >= 0; i--) {
      if (log[i].role === 'user') return i;
    }
    return -1;
  }, [log]);

  // Buka sidebar otomatis di layar desktop lebar.
  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
      setDrawerBuka(true);
    }
  }, []);

  // Muat riwayat multi-sesi & model tersimpan (sekali per pelanggan).
  useEffect(() => {
    if (!p || sudahInisialisasi.current === p.id) return;
    sudahInisialisasi.current = p.id;
    setSaldoToken(p.balance.tokens);

    let simpanModel = '';
    try {
      simpanModel = localStorage.getItem(`toko-chat-model:${toko.apiUrl}:${p.id}`) || '';
    } catch {
      simpanModel = '';
    }
    const modelAwal = simpanModel && bisa.some((x) => x.id === simpanModel) ? simpanModel : bisa[0]?.id || '';
    setModel(modelAwal);

    let daftar = bacaThreads(toko.apiUrl, p.id);
    if (!daftar.length) {
      const lama = bacaLog(toko, p.id);
      if (lama.length > 0) {
        const userPertama = lama.find((m) => m.role === 'user')?.content || '';
        daftar = [
          {
            id: buatIdSesi(),
            judul: ringkasJudul(userPertama),
            diperbarui: new Date().toISOString(),
            model: modelAwal,
            mode: 'diskusi',
            sistem: '',
            pesan: lama.map((m) => ({
              role: m.role === 'assistant' ? 'assistant' : 'user',
              content: m.content,
            })),
          },
        ];
        simpanThreads(toko.apiUrl, p.id, daftar);
      } else {
        daftar = [buatSesiBaru(modelAwal)];
      }
    }
    setSemuaSesi(daftar);
    setSesiAktifId(daftar[0].id);
    setModeId(daftar[0].mode || 'diskusi');
    setSistemKustom(daftar[0].sistem || '');
    if (daftar[0].model && bisa.some((x) => x.id === daftar[0].model)) {
      setModel(daftar[0].model);
    }
  }, [p, bisa, toko]);

  // Sinkronkan sisa token bila data profil dimuat ulang.
  useEffect(() => {
    if (p) setSaldoToken(p.balance.tokens);
  }, [p]);

  // Gulir otomatis ke bawah saat ada pesan/potongan baru bila pengguna dekat bawah.
  useEffect(() => {
    const el = logRef.current;
    if (!el || !dekatBawah) return;
    el.scrollTop = el.scrollHeight;
  }, [log, arus, dekatBawah]);

  // Tutup dropdown saat klik di luar atau tekan Escape.
  useEffect(() => {
    const padaKlik = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (modelWrapRef.current && !modelWrapRef.current.contains(target)) setMenuModelBuka(false);
      if (opsiWrapRef.current && !opsiWrapRef.current.contains(target)) setMenuOpsiBuka(false);
      if (modeWrapRef.current && !modeWrapRef.current.contains(target)) setMenuModeBuka(false);
    };
    const padaTombol = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuModelBuka(false);
        setMenuOpsiBuka(false);
        setMenuModeBuka(false);
        if (window.innerWidth < 1024) setDrawerBuka(false);
      }
    };
    document.addEventListener('mousedown', padaKlik);
    document.addEventListener('touchstart', padaKlik);
    document.addEventListener('keydown', padaTombol);
    return () => {
      document.removeEventListener('mousedown', padaKlik);
      document.removeEventListener('touchstart', padaKlik);
      document.removeEventListener('keydown', padaTombol);
    };
  }, []);

  // Hentikan streaming bila komponen dilepas.
  useEffect(() => () => henti.current?.abort(), []);

  function perbaruiSesiDaftar(idSesi: string, pengubah: (lama: SesiChat) => SesiChat) {
    setSemuaSesi((sebelum) => {
      const hasil = sebelum.map((s) => (s.id === idSesi ? pengubah(s) : s));
      if (p) {
        const adaIsi = hasil.filter((s) => s.pesan.length > 0 || s.id === idSesi);
        simpanThreads(toko.apiUrl, p.id, adaIsi.length ? adaIsi : hasil);
        const aktif = hasil.find((s) => s.id === idSesi);
        if (aktif) {
          simpanLog(
            toko,
            p.id,
            aktif.pesan.map((m) => ({ role: m.role, content: m.content })),
          );
        }
      }
      return hasil;
    });
  }

  function tutupDrawerDiMobile() {
    if (typeof window !== 'undefined' && window.innerWidth < 1024) setDrawerBuka(false);
  }

  function mulaiObrolanBaru() {
    henti.current?.abort();
    setGalatKirim('');
    setLampiran([]);
    setMasukan('');
    setArus(null);
    if (areaRef.current) areaRef.current.style.height = 'auto';

    if (sesiAktif && sesiAktif.pesan.length === 0) {
      setModeId('diskusi');
      setSistemKustom('');
      tutupDrawerDiMobile();
      areaRef.current?.focus();
      return;
    }

    const baru = buatSesiBaru(model);
    setSemuaSesi((sebelum) => {
      const urut = [baru, ...sebelum.filter((s) => s.pesan.length > 0)].slice(0, MAKS_SESI);
      if (p) {
        simpanThreads(toko.apiUrl, p.id, urut);
        simpanLog(toko, p.id, []);
      }
      return urut;
    });
    setSesiAktifId(baru.id);
    setModeId('diskusi');
    setSistemKustom('');
    setDekatBawah(true);
    setMenuOpsiBuka(false);
    tutupDrawerDiMobile();
    areaRef.current?.focus();
  }

  function pilihSesi(s: SesiChat) {
    if (s.id === sesiAktifId) {
      tutupDrawerDiMobile();
      return;
    }
    henti.current?.abort();
    setGalatKirim('');
    setArus(null);
    setSesiAktifId(s.id);
    setModeId(s.mode || 'diskusi');
    setSistemKustom(s.sistem || '');
    if (s.model && bisa.some((x) => x.id === s.model)) setModel(s.model);
    if (p) {
      simpanLog(
        toko,
        p.id,
        s.pesan.map((m) => ({ role: m.role, content: m.content })),
      );
    }
    setDekatBawah(true);
    tutupDrawerDiMobile();
  }

  function hapusSesi(idHapus: string) {
    if (idHapus === sesiAktifId) henti.current?.abort();
    const sisa = semuaSesi.filter((s) => s.id !== idHapus);
    if (sisa.length === 0) {
      const baru = buatSesiBaru(model);
      setSemuaSesi([baru]);
      setSesiAktifId(baru.id);
      setModeId('diskusi');
      setSistemKustom('');
      if (p) {
        simpanThreads(toko.apiUrl, p.id, []);
        simpanLog(toko, p.id, []);
      }
    } else {
      setSemuaSesi(sisa);
      if (idHapus === sesiAktifId) {
        setSesiAktifId(sisa[0].id);
        setModeId(sisa[0].mode || 'diskusi');
        setSistemKustom(sisa[0].sistem || '');
      }
      if (p) {
        simpanThreads(
          toko.apiUrl,
          p.id,
          sisa.filter((s) => s.pesan.length > 0),
        );
        if (idHapus === sesiAktifId) {
          simpanLog(
            toko,
            p.id,
            sisa[0].pesan.map((m) => ({ role: m.role, content: m.content })),
          );
        }
      }
    }
    setMenuOpsiBuka(false);
    toast('Percakapan dihapus.');
  }

  function pilihModel(idModel: string) {
    setModel(idModel);
    setMenuModelBuka(false);
    setCariModel('');
    if (p) {
      try {
        localStorage.setItem(`toko-chat-model:${toko.apiUrl}:${p.id}`, idModel);
      } catch {
        // Abaikan bila storage diblokir.
      }
    }
    if (sesiAktif) perbaruiSesiDaftar(sesiAktif.id, (s) => ({ ...s, model: idModel }));
  }

  function pilihMode(idMode: string) {
    setModeId(idMode);
    setMenuModeBuka(false);
    if (sesiAktif) perbaruiSesiDaftar(sesiAktif.id, (s) => ({ ...s, mode: idMode }));
  }

  function bukaDialogSistem() {
    setDrafSistem(sistemKustom);
    setMenuOpsiBuka(false);
    setDialogSistemBuka(true);
  }

  function simpanSistem() {
    const bersih = drafSistem.trim();
    setSistemKustom(bersih);
    if (sesiAktif) perbaruiSesiDaftar(sesiAktif.id, (s) => ({ ...s, sistem: bersih }));
    setDialogSistemBuka(false);
    toast(bersih ? 'Instruksi sistem disimpan.' : 'Instruksi sistem dikosongkan.');
  }

  async function salinPercakapan() {
    if (!sesiAktif || !log.length) return;
    setMenuOpsiBuka(false);
    const teks = formatTranskrip(sesiAktif.judul, log);
    try {
      await navigator.clipboard.writeText(teks);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = teks;
      ta.style.cssText = 'position:fixed;opacity:0';
      document.body.append(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast('Seluruh percakapan disalin.');
  }

  function unduhPercakapan() {
    if (!sesiAktif || !log.length) return;
    setMenuOpsiBuka(false);
    const isi = formatTranskrip(sesiAktif.judul, log);
    const namaAman =
      sesiAktif.judul
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'obrolan';
    const blob = new Blob([isi], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${namaAman}.md`;
    document.body.append(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function padaPilihFile(e: ChangeEvent<HTMLInputElement>) {
    const daftar = Array.from(e.target.files || []);
    e.target.value = '';
    if (!daftar.length) return;
    setGalatKirim('');

    const ruang = MAKS_LAMPIRAN - lampiran.length;
    if (ruang <= 0) {
      setGalatKirim(`Maksimal ${MAKS_LAMPIRAN} lampiran per pesan.`);
      return;
    }

    const tambahan: LampiranItem[] = [];
    for (const file of daftar.slice(0, ruang)) {
      const eks = ekstensiFile(file.name);
      const validTipe = file.type.startsWith('text/') || EKSTENSI_TEKS.has(eks);
      if (!validTipe) {
        setGalatKirim(
          'Saat ini hanya mendukung lampiran file teks atau kode (.txt, .md, .js, .py, .json, .csv, dll).',
        );
        continue;
      }
      if (file.size > MAKS_UKURAN_FILE) {
        setGalatKirim(`Ukuran "${file.name}" melebihi batas 100 KB.`);
        continue;
      }
      try {
        const isi = await file.text();
        tambahan.push({
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          nama: file.name,
          ukuran: file.size,
          isi,
        });
      } catch {
        setGalatKirim(`Gagal membaca file "${file.name}".`);
      }
    }
    if (tambahan.length) setLampiran((lama) => [...lama, ...tambahan]);
  }

  if (galat) {
    return (
      <div className="chat-app chat-status-wrap">
        <KotakGalat galat={galat} ulang={muatUlang} />
      </div>
    );
  }
  if (!p) {
    return (
      <div className="chat-app chat-status-wrap">
        <Memuat baris={6} />
      </div>
    );
  }

  const sisaAktif = saldoToken ?? p.balance.tokens;
  const penghalang = !p.email_verified ? 'verifikasi' : sisaAktif <= 0 ? 'saldo' : null;
  const sibuk = arus !== null;
  const namaModelSekarang = modelAktif?.name || 'Pilih model';
  const instruksiGabung = [modeAktif.instruksi, sistemKustom.trim()].filter(Boolean).join('\n\n');

  async function eksekusiStream(idSesi: string, riwayatDasar: PesanChat[]) {
    if (!p) return;
    setGalatKirim('');
    setArus('');
    setDekatBawah(true);

    const ac = new AbortController();
    henti.current = ac;
    let jawab = '';

    const potongan = riwayatDasar
      .slice(-BATAS_RIWAYAT)
      .map((m): ChatMessage => ({ role: m.role, content: m.content }));

    const susunPesan = (tanpaRoleSystem: boolean): ChatMessage[] => {
      if (!instruksiGabung) return potongan;
      if (!tanpaRoleSystem) {
        return [{ role: 'system' as ChatMessage['role'], content: instruksiGabung }, ...potongan];
      }
      return potongan.map((m, i) =>
        i === 0 && m.role === 'user'
          ? { ...m, content: `[Instruksi: ${instruksiGabung}]\n\n${m.content}` }
          : m,
      );
    };

    const panggil = async (tanpaRoleSystem: boolean) => {
      if (!kunci.current) kunci.current = await siapkanKunciChat(toko, p.id, t('chat.nama_kunci'));
      jawab = await kirimChat(toko, {
        apiKey: kunci.current,
        model: modelAktif?.id || model,
        messages: susunPesan(tanpaRoleSystem),
        signal: ac.signal,
        onPotongan: (s) => {
          jawab = s;
          setArus(s);
        },
      });
    };

    let akhir = riwayatDasar;
    try {
      try {
        await panggil(false);
      } catch (e) {
        const status = (e as { status?: number })?.status;
        if (status === 401 && !ac.signal.aborted) {
          lupakanKunciChat(toko, p.id);
          kunci.current = null;
          await panggil(false);
        } else if ((status === 400 || status === 422) && instruksiGabung && !ac.signal.aborted && !jawab) {
          await panggil(true);
        } else {
          throw e;
        }
      }
      if (jawab) {
        akhir = [
          ...riwayatDasar,
          { role: 'assistant', content: jawab, modelNama: namaModelSekarang, waktu: new Date().toISOString() },
        ];
      }
    } catch (e) {
      if (dibatalkan(e) || ac.signal.aborted) {
        if (jawab) {
          akhir = [
            ...riwayatDasar,
            {
              role: 'assistant',
              content: `${jawab}\n\n${t('chat.dihentikan')}`,
              modelNama: namaModelSekarang,
              waktu: new Date().toISOString(),
            },
          ];
        }
      } else {
        setGalatKirim(pesanGalat(e));
        if (jawab) {
          akhir = [
            ...riwayatDasar,
            { role: 'assistant', content: jawab, modelNama: namaModelSekarang, waktu: new Date().toISOString() },
          ];
        }
      }
    } finally {
      henti.current = null;
      perbaruiSesiDaftar(idSesi, (s) => ({
        ...s,
        diperbarui: new Date().toISOString(),
        model: modelAktif?.id || model,
        mode: modeId,
        sistem: sistemKustom,
        pesan: akhir,
      }));
      setArus(null);
      toko.me
        .get()
        .then((u) => setSaldoToken(u.balance.tokens))
        .catch(() => undefined);
      areaRef.current?.focus();
    }
  }

  async function kirimPesan(teksPaksa?: string) {
    if (sibuk || penghalang || !bisa.length || !p) return;
    const sumberTeks = typeof teksPaksa === 'string' ? teksPaksa : masukan;
    const teks = sumberTeks.trim();
    const filesDipakai = typeof teksPaksa === 'string' ? [] : lampiran;
    if (!teks && !filesDipakai.length) return;

    const kontenApi = gabungPesanDenganLampiran(teks, filesDipakai);
    const metaLampiran: LampiranMeta[] | undefined = filesDipakai.length
      ? filesDipakai.map((f) => ({ nama: f.nama, ukuran: f.ukuran }))
      : undefined;

    const pesanUser: PesanChat = {
      role: 'user',
      content: kontenApi,
      tampil: teks || (filesDipakai.length ? `Kirim ${filesDipakai.length} lampiran.` : ''),
      lampiran: metaLampiran,
      waktu: new Date().toISOString(),
    };

    const idTarget = sesiAktif?.id || buatIdSesi();
    const baru: PesanChat[] = [...log, pesanUser];
    const judulBaru = log.length === 0 ? ringkasJudul(teks || filesDipakai[0]?.nama || 'Obrolan baru') : undefined;

    if (!sesiAktif) {
      const sesiBaru: SesiChat = {
        id: idTarget,
        judul: judulBaru || 'Obrolan baru',
        diperbarui: new Date().toISOString(),
        model: modelAktif?.id || model,
        mode: modeId,
        sistem: sistemKustom,
        pesan: baru,
      };
      setSemuaSesi((lama) => [sesiBaru, ...lama]);
      setSesiAktifId(idTarget);
      simpanThreads(toko.apiUrl, p.id, [sesiBaru, ...semuaSesi]);
    } else {
      perbaruiSesiDaftar(idTarget, (s) => ({
        ...s,
        judul: judulBaru ?? s.judul,
        diperbarui: new Date().toISOString(),
        model: modelAktif?.id || model,
        mode: modeId,
        sistem: sistemKustom,
        pesan: baru,
      }));
    }

    if (typeof teksPaksa !== 'string') {
      setMasukan('');
      setLampiran([]);
      if (areaRef.current) areaRef.current.style.height = 'auto';
    }
    await eksekusiStream(idTarget, baru);
  }

  async function buatUlangTerakhir() {
    if (sibuk || penghalang || !sesiAktif || indeksUserTerakhir < 0) return;
    const dasar = log.slice(0, indeksUserTerakhir + 1);
    perbaruiSesiDaftar(sesiAktif.id, (s) => ({ ...s, pesan: dasar }));
    await eksekusiStream(sesiAktif.id, dasar);
  }

  function padaSubmit(e: FormEvent) {
    e.preventDefault();
    if (sibuk) henti.current?.abort();
    else void kirimPesan();
  }

  const bolehKirim = !penghalang && bisa.length > 0 && (masukan.trim().length > 0 || lampiran.length > 0);
  const daftarSesiTampil = semuaSesi.filter((s) => s.pesan.length > 0 || s.id === sesiAktifId);

  return (
    <div className={`chat-app${drawerBuka ? ' drawer-terbuka' : ''}`}>
      <button
        type="button"
        className={`chat-backdrop${drawerBuka ? ' aktif' : ''}`}
        aria-label={t('umum.tutup')}
        onClick={() => setDrawerBuka(false)}
      />

      <aside className={`chat-drawer${drawerBuka ? ' terbuka' : ''}`} aria-label="Menu chat">
        <div className="chat-drawer-kepala">
          <strong>{t('chat.judul')}</strong>
          <button
            type="button"
            className="chat-ikon-btn"
            aria-label={t('umum.tutup')}
            onClick={() => setDrawerBuka(false)}
          >
            <Ikon nama="tutup" kelas="ikon-kecil" />
          </button>
        </div>

        <button type="button" className="tombol tombol-utama tombol-penuh chat-baru-btn" onClick={mulaiObrolanBaru}>
          <Ikon nama="tambah" kelas="ikon-kecil" />
          <span>Obrolan baru</span>
        </button>

        <div className="chat-drawer-riwayat">
          <div className="chat-drawer-label">Riwayat obrolan</div>
          {daftarSesiTampil.length === 0 || daftarSesiTampil.every((s) => s.pesan.length === 0) ? (
            <p className="chat-drawer-kosong">Belum ada riwayat tersimpan.</p>
          ) : (
            <ul className="chat-thread-list">
              {daftarSesiTampil.map((s) => (
                <li key={s.id} className={s.id === sesiAktifId ? 'aktif' : ''}>
                  <button type="button" className="chat-thread-pilih" onClick={() => pilihSesi(s)}>
                    <Ikon nama="chat" kelas="ikon-kecil" />
                    <span className="chat-thread-teks">
                      <strong>{s.judul}</strong>
                      <small>{waktuRelatif(s.diperbarui)}</small>
                    </span>
                  </button>
                  {s.pesan.length > 0 ? (
                    <button
                      type="button"
                      className="chat-thread-hapus"
                      aria-label={`Hapus ${s.judul}`}
                      onClick={() => hapusSesi(s.id)}
                    >
                      <Ikon nama="sampah" kelas="ikon-kecil" />
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="chat-drawer-bawah">
          <div className="chat-token-kartu">
            <div>
              <span>{t('dasbor.saldo')}</span>
              <strong>
                {angka(sisaAktif)} <small>{t('dasbor.satuan_token')}</small>
              </strong>
            </div>
            <Link className="tombol tombol-utama tombol-kecil" href="/dasbor/isi-saldo">
              {t('dasbor.isi_saldo')}
            </Link>
          </div>
          <nav className="chat-nav-dasbor" aria-label="Menu dasbor">
            {MENU_DASBOR_CEPAT.map(([href, kunciTeks, ikon]) => (
              <Link key={href} href={href} onClick={tutupDrawerDiMobile}>
                <Ikon nama={ikon} kelas="ikon-kecil" />
                <span>{t(kunciTeks)}</span>
              </Link>
            ))}
          </nav>
        </div>
      </aside>

      <section className="chat-utama" aria-label={t('chat.judul')}>
        <header className="chat-bar">
          <button
            type="button"
            className="chat-ikon-btn"
            aria-expanded={drawerBuka}
            aria-label="Riwayat & menu"
            onClick={() => setDrawerBuka((v) => !v)}
          >
            <Ikon nama="menu" />
          </button>

          <div className="chat-model-wrap" ref={modelWrapRef}>
            <button
              type="button"
              className="chat-model-btn"
              aria-expanded={menuModelBuka}
              aria-haspopup="listbox"
              disabled={!bisa.length}
              onClick={() => {
                setMenuModelBuka((v) => !v);
                setMenuOpsiBuka(false);
                setMenuModeBuka(false);
              }}
            >
              <span className="chat-model-nama">{namaModelSekarang}</span>
              <Ikon nama="turun" kelas="ikon-kecil" />
            </button>
            {menuModelBuka ? (
              <div className="chat-popover chat-model-menu" role="listbox" aria-label={t('chat.model')}>
                {bisa.length > 5 ? (
                  <div className="chat-model-cari">
                    <Ikon nama="cari" kelas="ikon-kecil" />
                    <input
                      type="search"
                      placeholder={t('model.cari')}
                      value={cariModel}
                      onChange={(e) => setCariModel(e.target.value)}
                    />
                  </div>
                ) : null}
                <div className="chat-model-list">
                  {modelTerfilter.length === 0 ? (
                    <div className="chat-popover-kosong">{t('model.kosong')}</div>
                  ) : (
                    modelTerfilter.map((m) => {
                      const dipilih = m.id === (modelAktif?.id || model);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          role="option"
                          aria-selected={dipilih}
                          className={`chat-model-item${dipilih ? ' aktif' : ''}`}
                          onClick={() => pilihModel(m.id)}
                        >
                          <div className="chat-model-item-teks">
                            <strong>{m.name}</strong>
                            <span>
                              {[
                                m.family || '',
                                m.context ? `Konteks ${ringkas(m.context)}` : '',
                                m.input_per_million != null ? `In ${rupiah(m.input_per_million)}` : '',
                              ]
                                .filter(Boolean)
                                .join(' · ') || m.id}
                            </span>
                          </div>
                          {dipilih ? <Ikon nama="centang" kelas="ikon-kecil chat-cek" /> : null}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            ) : null}
          </div>

          <div className="chat-opsi-wrap" ref={opsiWrapRef}>
            <button
              type="button"
              className="chat-ikon-btn"
              aria-expanded={menuOpsiBuka}
              aria-haspopup="menu"
              aria-label="Opsi percakapan"
              onClick={() => {
                setMenuOpsiBuka((v) => !v);
                setMenuModelBuka(false);
                setMenuModeBuka(false);
              }}
            >
              <Ikon nama="lainnya" />
              {sistemKustom.trim() ? <span className="chat-titik-aktif" aria-hidden="true" /> : null}
            </button>
            {menuOpsiBuka ? (
              <div className="chat-popover chat-opsi-menu" role="menu">
                <button type="button" role="menuitem" onClick={mulaiObrolanBaru}>
                  <Ikon nama="tambah" kelas="ikon-kecil" />
                  <span>Obrolan baru</span>
                </button>
                <button type="button" role="menuitem" onClick={bukaDialogSistem}>
                  <Ikon nama="pengaturan" kelas="ikon-kecil" />
                  <span>{sistemKustom.trim() ? 'Instruksi sistem (aktif)' : 'Instruksi sistem'}</span>
                </button>
                <button type="button" role="menuitem" disabled={!log.length} onClick={() => void salinPercakapan()}>
                  <Ikon nama="salin" kelas="ikon-kecil" />
                  <span>Salin percakapan</span>
                </button>
                <button type="button" role="menuitem" disabled={!log.length} onClick={unduhPercakapan}>
                  <Ikon nama="unduh" kelas="ikon-kecil" />
                  <span>Unduh percakapan (.md)</span>
                </button>
                <div className="chat-popover-garis" />
                <button
                  type="button"
                  role="menuitem"
                  className="bahaya"
                  disabled={!log.length}
                  onClick={() => sesiAktif && hapusSesi(sesiAktif.id)}
                >
                  <Ikon nama="sampah" kelas="ikon-kecil" />
                  <span>{t('chat.hapus')}</span>
                </button>
              </div>
            ) : null}
          </div>
        </header>

        {penghalang === 'verifikasi' ? (
          <div className="chat-peringatan">
            <Ikon nama="surat" kelas="ikon-kecil" />
            <span>{t('chat.perlu_verifikasi')}</span>
            <Link className="tombol tombol-kecil" href="/verifikasi">
              {t('dasbor.verifikasi_tombol')}
            </Link>
          </div>
        ) : null}
        {penghalang === 'saldo' ? (
          <div className="chat-peringatan">
            <Ikon nama="dompet" kelas="ikon-kecil" />
            <span>Token Anda sudah habis. Beli token dulu untuk melanjutkan chat.</span>
            <Link className="tombol tombol-kecil tombol-utama" href="/dasbor/isi-saldo">
              {t('dasbor.isi_saldo')}
            </Link>
          </div>
        ) : null}

        <div
          className="chat-log"
          ref={logRef}
          aria-live="polite"
          onScroll={(e) => {
            const el = e.currentTarget;
            setDekatBawah(el.scrollHeight - el.scrollTop - el.clientHeight < 120);
          }}
        >
          {log.length === 0 && arus === null ? (
            <div className="chat-kosong">
              <div className="chat-kosong-ikon" aria-hidden="true">
                <Ikon nama="chat" kelas="ikon-besar" />
              </div>
              <h1>Apa yang bisa dibantu hari ini?</h1>
              <p>Biaya dipotong dari sisa token sesuai pemakaian.</p>
              <div className="chat-saran-grid">
                {SARAN_AWAL.map((s) => (
                  <button
                    key={s.judul}
                    type="button"
                    className="chat-saran-kartu"
                    onClick={() => {
                      if (!penghalang && bisa.length) void kirimPesan(s.prompt);
                      else setMasukan(s.prompt);
                    }}
                  >
                    <strong>{s.judul}</strong>
                    <span>{s.isi}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="chat-aliran">
              {log.map((m, i) =>
                m.role === 'user' ? (
                  // biome-ignore lint/suspicious/noArrayIndexKey: urutan pesan tetap
                  <article key={i} className="chat-baris chat-baris-user">
                    <div className="chat-gelembung-user">
                      {m.lampiran && m.lampiran.length > 0 ? (
                        <div className="chat-user-lampiran">
                          {m.lampiran.map((f, j) => (
                            // biome-ignore lint/suspicious/noArrayIndexKey: urutan lampiran tetap
                            <span key={j} className="chat-lampiran-tag">
                              <Ikon nama="file" kelas="ikon-kecil" />
                              <span>{f.nama}</span>
                            </span>
                          ))}
                        </div>
                      ) : null}
                      <div className="chat-user-teks">{m.tampil ?? m.content}</div>
                    </div>
                  </article>
                ) : (
                  <JawabanAI
                    // biome-ignore lint/suspicious/noArrayIndexKey: urutan pesan tetap
                    key={i}
                    teks={m.content}
                    modelNama={m.modelNama || namaModelSekarang}
                    terakhir={i === log.length - 1}
                    sibuk={sibuk}
                    onUlang={() => void buatUlangTerakhir()}
                  />
                ),
              )}
              {arus !== null ? (
                arus === '' ? (
                  <article className="chat-baris chat-baris-ai">
                    <div className="chat-avatar-ai" aria-hidden="true">
                      <Ikon nama="chat" kelas="ikon-kecil" />
                    </div>
                    <div className="chat-ai-badan">
                      <div className="chat-ai-label">{namaModelSekarang}</div>
                      <div className="chat-mengetik">
                        <span />
                        <span />
                        <span />
                      </div>
                    </div>
                  </article>
                ) : (
                  <JawabanAI teks={arus} modelNama={namaModelSekarang} mengalir />
                )
              ) : null}
              {galatKirim ? (
                <div className="pesan pesan-galat chat-galat" role="alert">
                  <Ikon nama="peringatan" kelas="ikon-kecil" />
                  <span>{galatKirim}</span>
                </div>
              ) : null}
            </div>
          )}
        </div>

        {!dekatBawah && log.length > 0 ? (
          <button
            type="button"
            className="chat-ke-bawah"
            aria-label="Gulir ke pesan terbaru"
            onClick={() => {
              if (logRef.current) logRef.current.scrollTo({ top: logRef.current.scrollHeight, behavior: 'smooth' });
              setDekatBawah(true);
            }}
          >
            <Ikon nama="panah_bawah" kelas="ikon-kecil" />
          </button>
        ) : null}

        <div className="chat-komposer-bungkus">
          <form className="chat-komposer" onSubmit={padaSubmit}>
            {lampiran.length > 0 ? (
              <div className="chat-lampiran-baris">
                {lampiran.map((f) => (
                  <span key={f.id} className="chat-lampiran-chip">
                    <Ikon nama="file" kelas="ikon-kecil" />
                    <span className="chat-lampiran-nama">{f.nama}</span>
                    <small>{formatUkuran(f.ukuran)}</small>
                    <button
                      type="button"
                      aria-label={`Hapus ${f.nama}`}
                      onClick={() => setLampiran((lama) => lama.filter((x) => x.id !== f.id))}
                    >
                      <Ikon nama="tutup" kelas="ikon-kecil" />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}

            <textarea
              ref={areaRef}
              className="chat-input"
              rows={1}
              placeholder="Tulis pesan..."
              aria-label={t('chat.tulis')}
              value={masukan}
              disabled={!!penghalang || !bisa.length}
              onChange={(e) => {
                setMasukan(e.target.value);
                e.target.style.height = 'auto';
                e.target.style.height = `${Math.min(168, e.target.scrollHeight)}px`;
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void kirimPesan();
                }
              }}
            />

            <div className="chat-komposer-aksi">
              <div className="chat-komposer-kiri">
                <input
                  ref={fileRef}
                  type="file"
                  multiple
                  hidden
                  accept=".txt,.md,.csv,.tsv,.json,.js,.mjs,.ts,.tsx,.jsx,.py,.html,.css,.scss,.sql,.xml,.yaml,.yml,.log,.ini,.toml,.sh,.php,.go,.java,.c,.cpp,.rs,text/*"
                  onChange={(e) => void padaPilihFile(e)}
                />
                <button
                  type="button"
                  className="chat-alat-btn"
                  aria-label="Lampirkan file teks atau kode"
                  title="Lampirkan file teks/kode (maks. 100 KB)"
                  disabled={!!penghalang || !bisa.length || sibuk}
                  onClick={() => fileRef.current?.click()}
                >
                  <Ikon nama="klip" />
                </button>

                <div className="chat-mode-wrap" ref={modeWrapRef}>
                  <button
                    type="button"
                    className={`chat-mode-pil${modeId !== 'diskusi' ? ' aktif' : ''}`}
                    aria-expanded={menuModeBuka}
                    aria-haspopup="listbox"
                    disabled={!!penghalang || !bisa.length}
                    onClick={() => {
                      setMenuModeBuka((v) => !v);
                      setMenuModelBuka(false);
                      setMenuOpsiBuka(false);
                    }}
                  >
                    <span>{modeAktif.label}</span>
                    <Ikon nama="turun" kelas="ikon-kecil" />
                  </button>
                  {menuModeBuka ? (
                    <div className="chat-popover chat-mode-menu" role="listbox" aria-label="Mode chat">
                      {DAFTAR_MODE.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          role="option"
                          aria-selected={m.id === modeId}
                          className={`chat-model-item${m.id === modeId ? ' aktif' : ''}`}
                          onClick={() => pilihMode(m.id)}
                        >
                          <div className="chat-model-item-teks">
                            <strong>{m.label}</strong>
                            <span>{m.deskripsi}</span>
                          </div>
                          {m.id === modeId ? <Ikon nama="centang" kelas="ikon-kecil chat-cek" /> : null}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>

                {sistemKustom.trim() ? (
                  <button
                    type="button"
                    className="chat-sistem-pil"
                    title="Ubah instruksi sistem"
                    onClick={bukaDialogSistem}
                  >
                    <Ikon nama="pengaturan" kelas="ikon-kecil" />
                    <span>Sistem</span>
                  </button>
                ) : null}
              </div>

              <button
                type="submit"
                className={`chat-kirim-bulat${sibuk ? ' berhenti' : ''}`}
                aria-label={sibuk ? t('chat.berhenti') : t('chat.kirim')}
                disabled={sibuk ? false : !bolehKirim}
              >
                <Ikon nama={sibuk ? 'berhenti' : 'panah_atas'} />
              </button>
            </div>
          </form>
        </div>
      </section>

      {dialogSistemBuka ? (
        <Dialog label="Instruksi sistem" onTutup={() => setDialogSistemBuka(false)}>
          <h2>Instruksi sistem</h2>
          <p className="redup kecil">
            Tambahkan arahan khusus untuk AI pada obrolan ini (misalnya gaya bahasa, peran, atau format jawaban).
          </p>
          <div className="isian">
            <label htmlFor="instruksi-sistem">Arahan untuk AI</label>
            <textarea
              id="instruksi-sistem"
              className="input"
              rows={4}
              placeholder="Contoh: Selalu jawab dengan bahasa Indonesia santai dan sertakan contoh kode singkat."
              value={drafSistem}
              onChange={(e) => setDrafSistem(e.target.value)}
            />
          </div>
          <div className="dialog-aksi">
            {sistemKustom.trim() ? (
              <button
                type="button"
                className="tombol tombol-bahaya"
                style={{ marginRight: 'auto' }}
                onClick={() => {
                  setDrafSistem('');
                  setSistemKustom('');
                  if (sesiAktif) perbaruiSesiDaftar(sesiAktif.id, (s) => ({ ...s, sistem: '' }));
                  setDialogSistemBuka(false);
                  toast('Instruksi sistem direset.');
                }}
              >
                Reset
              </button>
            ) : null}
            <button type="button" className="tombol" onClick={() => setDialogSistemBuka(false)}>
              {t('umum.batal')}
            </button>
            <button type="button" className="tombol tombol-utama" onClick={simpanSistem}>
              {t('umum.simpan')}
            </button>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
