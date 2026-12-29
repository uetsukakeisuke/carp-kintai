import Link from '@/components/IntentLink';
import { describePunchFace, faceReviewEntries, type PunchFaceInput } from '@/lib/punch-face-detail';
import { hm, dateLabel } from '@/lib/time';
import styles from './FacePunchDetails.module.css';

type Event = PunchFaceInput & {id:number|string;staff_id:number;work_date:string};
function Detail({p}:{p:PunchFaceInput}){
  const info=describePunchFace(p);
  return <div className={styles.details}>
    <dl><dt>打刻経路</dt><dd>{info.route}</dd><dt>照合結果</dt><dd>{info.label}</dd><dt>判定の根拠</dt><dd>{info.reason}</dd><dt>顔写真</dt><dd>{info.photo}</dd>
    {(p.original_minute!=null||p.correction_reason)&&<><dt>打刻の修正・補足</dt><dd>{p.original_minute!=null&&<>修正前 {hm(p.original_minute)}。 </>}{p.correction_reason}{p.face&&p.original_minute!=null&&<> 顔照合結果は元の打刻時の記録です（修正後の時刻で再照合したものではありません）。</>}</dd></>}</dl>
  </div>
}
export function ManagerPunchLog({punches}:{punches:Event[]}){
  if(!punches.length)return <span className="sub">打刻なし</span>;
  return <div className={styles.log}>
    {punches.map(p=>{
      const info=describePunchFace(p);
      return <details key={String(p.id)} className={styles.event} id={`punch-${p.id}`}>
        <summary><span className={styles.time}><b>{info.event}</b> <span className="num">{info.time}</span></span>
          <span className={info.needsReview?styles.warn:styles.status}>{info.label}</span>
          {p.via==='auto'&&<span className="flag f-late">自動退勤</span>}
          {p.via!=='auto'&&p.correction_reason&&<span className="ed">修正済み</span>}
          <span className={styles.more}>詳細</span>
        </summary>
        <Detail p={p}/>
      </details>
    })}
    <p className={styles.note}>顔確認の結果だけが記録され、顔写真は保存されません。休憩の打刻記録も、この一覧では省略せず表示しています。</p>
  </div>;
}
export function FaceCheckOverview({punches,staff,storeId,period}:{punches:Event[];staff:{id:number;name:string;store_id?:number|null;active?:boolean}[];storeId?:number;period:string}){
  const items=faceReviewEntries(punches,staff);
  if(!items.length)return null;
  const first=describePunchFace(items[0]);
  return <details className={`card ${styles.overview}`}>
    <summary><b>顔照合の要確認：{items.length}打刻（{period}）</b><span className={styles.preview}>{items[0].name} {dateLabel(items[0].work_date)} {first.event} {first.time}・{first.label}{items.length>1?' ほか':''}</span><span className={styles.more}>打刻の詳細を開く</span></summary>
    <p className={styles.note}>打刻ごとの照合結果です。同じ人・同じ日でも別々に表示します。顔写真そのものは保存されていません。</p>
    <div className={styles.overviewList}>
    {items.map(p=>{const info=describePunchFace(p);const person=staff.find(s=>s.id===p.staff_id);const canLink=person?.active!==false&&(person?.store_id===undefined||person.store_id===storeId);return <details className={styles.event} key={String(p.id)}>
      <summary><b>{p.name}</b><span>{dateLabel(p.work_date)}</span><span className={styles.time}><b>{info.event}</b> <span className="num">{info.time}</span></span><span className={styles.warn}>{info.label}</span><span className={styles.more}>詳細</span></summary>
      <Detail p={p}/>
      {canLink&&<Link className={styles.dayLink} href={`/manage/attendance?store=${storeId??''}&d=${p.work_date}#punch-${p.id}`}>その日の勤怠実績へ</Link>}
    </details>;})}
    </div>
  </details>;
}
