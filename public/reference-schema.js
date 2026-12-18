export function validReference(value, session) {
  const text=(s,max)=>typeof s==='string'&&!!s.trim()&&s.length<=max;
  const list=(a,min,max,size)=>Array.isArray(a)&&a.length>=min&&a.length<=max&&a.every(s=>text(s,size));
  if(!value||value.version!==1||!['material','knowledge','framework','insufficient'].includes(value.basis)||!list(value.points,1,5,700)||!list(value.steps,1,6,700)||!text(value.example,2200)||!list(value.caveats,1,4,600)||!text(value.check,500)||!Array.isArray(value.refs)||value.refs.length>6)return false;
  if(value.refs.some(r=>!r||!text(r.sourceId,30)||!text(r.quote,500)||!session.material?.sources?.find(s=>s.id===r.sourceId)?.text.includes(r.quote)))return false;
  if(session.plan?.track==='project'&&(!['material','insufficient'].includes(value.basis)||(value.basis==='material'&&!value.refs.length)))return false;
  return true;
}
