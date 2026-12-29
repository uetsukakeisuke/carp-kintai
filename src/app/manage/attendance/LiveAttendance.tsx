'use client';
import {useEffect,useState} from 'react';
import {LIVE_LABEL,type LiveBoard,type LiveRow} from '@/lib/attendance-live-status';
import styles from './LiveAttendance.module.css';

/** 月の実績表示とは独立した現在の状態。画面非表示中は通信しない。 */
export function LiveAttendance({storeId}:{storeId:number}) {
  const [board,setBoard]=useState<LiveBoard|null>(null), [stale,setStale]=useState(false);
  useEffect(()=>{
    let live=true, controller:AbortController|null=null;
    setBoard(null);setStale(false);
    const load=async()=>{
      if(document.visibilityState!=='visible'||controller)return;
      const c=new AbortController();controller=c;
      const timer=setTimeout(()=>c.abort(),10_000);
      try{
        const r=await fetch('/api/manage/attendance-now?store='+storeId,{cache:'no-store',signal:c.signal});
        if(!r.ok)throw new Error(String(r.status));
        const b=await r.json() as LiveBoard;
        if(live){setBoard(b);setStale(false);}
      }catch{if(live)setStale(true);}
      finally{clearTimeout(timer);controller=null;}
    };
    void load();
    const id=setInterval(load,30_000);
    document.addEventListener('visibilitychange',load);
    window.addEventListener('focus',load);
    return()=>{live=false;controller?.abort();clearInterval(id);document.removeEventListener('visibilitychange',load);window.removeEventListener('focus',load);};
  },[storeId]);
  const important=board?.rows.filter(row=>row.warning||['working','break','review','gap','absent'].includes(row.state))??[];
  const others=board?.rows.filter(row=>!important.includes(row))??[];
  const count=(state:string)=>board?.rows.filter(row=>row.state===state).length??0;
  const renderRow=(row:LiveRow)=><article key={row.id} className={styles.card} data-state={row.state}>
      <div><b>{row.name}</b><span className={styles.badge}>{LIVE_LABEL[row.state]}</span></div>
      <small>{row.detail}</small>{row.warning&&<small className={styles.warn}>{row.warning}</small>}
    </article>;
  return <section className={styles.board} aria-label="現在のスタッフ状況">
    <header><h2>今のスタッフ状況</h2><span aria-live="polite">{stale?'更新失敗・最後の取得時点の表示':board?'30秒ごと更新':'読み込み中'}</span></header>
    <p className="sub">{board?board.date+' '+board.asOf+'（日本時間）取得':stale?'現在状態を取得できません。':'現在状態を取得しています。'} ／ 選択した実績日・月とは別の、打刻に基づく状態です。</p>
    {board&&<>
      <div className={styles.counts}><span>勤務中 {count('working')}人</span><span>休憩中 {count('break')}人</span><span>要確認 {board.rows.filter(row=>row.state==='review'||row.warning).length}人</span><span>中抜け {count('gap')}人</span><span>未出勤 {count('before')+count('absent')}人</span><span>退勤済み {count('done')}人</span><span>予定なし {count('none')}人</span></div>
      {important.length>0&&<div className={styles.cards}>{important.map(renderRow)}</div>}
      {others.length>0&&<details className={styles.other}><summary>その他のスタッフ {others.length}人（全員の状態を確認）</summary><div className={styles.cards}>{others.map(renderRow)}</div></details>}
      {!board.rows.length&&<p className="sub">対象スタッフなし</p>}
    </>}
  </section>;
}
