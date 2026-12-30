// Visible labels encode explicit instruction markers only; they confer no extra permissions.
export function taskLabel(title:string){
 const m=/^\s*【(DOT|DOT・緊急)】\s*/u.exec(title);
 return {dot:!!m,urgent:m?.[1]==='DOT・緊急'||/^\s*緊急[！!]/u.test(title.replace(m?.[0]??'', '')),text:m?title.slice(m[0].length):title};
}
