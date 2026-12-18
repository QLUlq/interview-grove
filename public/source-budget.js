// Bound short-context model input without silently dropping selected files.
export function fitSourceBudget(sources,limit=20000) {
  const originalCharacters=sources.reduce((n,s)=>n+s.text.length,0);
  if(originalCharacters<=limit)return {sources,adapted:false,originalCharacters,characters:originalCharacters,clipped:0};
  const marker='\n/* …模型输入限制，省略片段… */\n',budget=limit-sources.length*marker.length*2;
  let low=0,high=6500;
  while(low<high){const mid=Math.ceil((low+high)/2);if(sources.reduce((n,s)=>n+Math.min(mid,s.text.length),0)<=budget)low=mid;else high=mid-1;}
  let clipped=0;
  const fitted=sources.map(s=>{
    if(s.text.length<=low)return s;clipped++;
    const head=Math.floor(low*.5),middle=Math.floor(low*.25),tail=low-head-middle,center=Math.floor(s.text.length/2);
    return {...s,text:s.text.slice(0,head)+marker+s.text.slice(center,center+middle)+marker+s.text.slice(-tail)};
  });
  return {sources:fitted,adapted:true,originalCharacters,characters:fitted.reduce((n,s)=>n+s.text.length,0),clipped};
}
