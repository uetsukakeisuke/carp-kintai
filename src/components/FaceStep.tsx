'use client';
import { useState } from 'react';
import { FaceCapture } from './FaceCapture';
import { PHOTO_NOTICE, PHOTO_NOTICE_TEXT, type FacePunchResult } from '@/lib/punch-photo';
import { getLocalFace, saveLocalFace, faceDistance, FACE_THRESHOLD } from '@/lib/face-local';

/**
 * 打刻前の顔の確認（端末ごとに独立）。
 * この端末にまだ顔がなければ、本人がその場で登録する。登録済みなら照合する。
 */
export function FaceStep({ staffId, onResult, photosEnabled = false }: { staffId: number; onResult: (r: FacePunchResult) => void; photosEnabled?:boolean }) {
  const has = !!getLocalFace(staffId);
  const [mode, setMode] = useState<'check' | 'register' | 'reregister'>(has ? 'check' : 'register');
  const [agree, setAgree] = useState(false);
  const [ready, setReady] = useState(has&&!photosEnabled);
  const [savePhoto,setSavePhoto]=useState(false);

  const done = (d: number[],jpeg?:string,source?:'camera'|'file') => {
    const photo=savePhoto?{jpeg:jpeg??'',source:source??'camera',notice:PHOTO_NOTICE} as const:undefined;
    if (mode === 'check') {
      const f = getLocalFace(staffId);
      if (!f) return onResult({ r: 'skipped' });
      const dist = faceDistance(d, f.d);
      return onResult({ r: dist >= FACE_THRESHOLD ? 'mismatch' : source === 'file' ? 'file' : f.re ? 'reregistered' : 'ok', dist, photo });
    }
    saveLocalFace(staffId, d);
    onResult({ r: mode === 'reregister' ? 'reregistered' : source === 'file' ? 'file' : 'registered', photo });
  };

  // 登録済みの人は、顔が合った時点で撮影ボタンなしで進む
  const matches = (d: number[]) => { const f = getLocalFace(staffId); return !!f && faceDistance(d, f.d) < FACE_THRESHOLD; };

  if (!ready) {
    return (
      <div className="consent">
        <b>{mode === 'check' ? '打刻時の顔写真の確認' : mode === 'reregister' ? 'この端末の顔を登録し直します' : 'この端末で、はじめに自分の顔を登録します'}</b>
        <ul>
          <li>目的：勤怠打刻の本人確認（代わりに打刻することの防止）だけに使います</li>
          <li>照合に使う顔の特徴を表す数値は、この端末だけに保存します。</li>
          {photosEnabled && <li>{PHOTO_NOTICE_TEXT}</li>}
          {!photosEnabled && <li>顔写真は保存しません。</li>}
          <li>次からは、打刻のたびにこの顔と照合します{mode === 'reregister' ? '。登録し直したことは店長に伝わります' : ''}</li>
        </ul>
        {mode!=='check' && <label><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> 端末への顔登録に同意します</label>}
        <div className="row" style={{ gap: 8, justifyContent: 'center', marginTop: 6 }}>
          {photosEnabled && <button type="button" className="btn primary" disabled={mode!=='check'&&!agree} onClick={() => {setSavePhoto(true);setReady(true);}}>写真を保存して打刻</button>}
          <button type="button" className={photosEnabled?'btn':'btn primary'} disabled={mode!=='check'&&!agree} onClick={() => {setSavePhoto(false);setReady(true);}}>{photosEnabled?'写真を保存せず顔確認して打刻':'顔を登録して打刻'}</button>
          <button type="button" className="btn ghost" onClick={() => onResult({ r: 'skipped' })}>顔なしで打刻（店長確認）</button>
        </div>
      </div>
    );
  }
  return (
    <>
      <p className="meta" style={{ margin: 0 }}>{mode === 'check' ? savePhoto?'顔を映すと自動で打刻します。照合した写真を保存します。':'顔を映すと自動で打刻します。写真は保存されません。' : '登録する顔を写してください（本人だけが写るように）。'}</p>
      <FaceCapture key={mode} autoMatch={mode === 'check' ? matches : undefined} capturePhoto={savePhoto} onDone={done} onSkip={() => onResult({ r: 'skipped' })} skipLabel="顔なしで打刻（店長確認）" />
      {mode === 'check' && (
        <p className="sub" style={{ textAlign: 'center', margin: 0 }}>
          うまく照合できないときは <button type="button" className="linkbtn" onClick={() => { setMode('reregister'); setSavePhoto(false); setAgree(false); setReady(false); }}>この端末の顔を登録し直す</button>
        </p>
      )}
    </>
  );
}
