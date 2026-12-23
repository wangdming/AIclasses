(function(root){
  const collator=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});
  const digits={零:0,〇:0,一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9};
  function ordinal(value){
    const label=String(value||'').normalize('NFKC');
    const arabic=label.match(/\d+/);
    if(arabic)return Number(arabic[0]);
    const chinese=label.match(/[零〇一二两三四五六七八九十百]+/);
    if(!chinese)return Number.POSITIVE_INFINITY;
    const word=chinese[0];
    if(word.includes('百')){
      const [hundreds,rest]=word.split('百');
      return (digits[hundreds]||1)*100+(rest?ordinal(rest):0);
    }
    if(word.includes('十')){
      const [tens,units]=word.split('十');
      return (tens?digits[tens]||0:1)*10+(units?digits[units]||0:0);
    }
    return [...word].reduce((n,char)=>n*10+(digits[char]||0),0);
  }
  function namedOrdinal(value,kind){
    const label=String(value||'').normalize('NFKC');
    const match=label.match(kind==='grade'
      ? /([0-9零〇一二两三四五六七八九十百]+)\s*年(?:级)?/
      : /([0-9零〇一二两三四五六七八九十百]+)\s*班/);
    return ordinal(match?.[1]||label);
  }
  function compareOrdinal(a,b){
    if(Number.isFinite(a)&&Number.isFinite(b))return a-b;
    if(Number.isFinite(a))return -1;
    if(Number.isFinite(b))return 1;
    return 0;
  }
  function sortGrades(grades){
    return [...grades].sort((a,b)=>compareOrdinal(namedOrdinal(a.name,'grade'),namedOrdinal(b.name,'grade'))
      ||collator.compare(String(a.name||''),String(b.name||''))
      ||collator.compare(String(a.id||''),String(b.id||'')));
  }
  function sort(classes,grades=[]){
    const gradeNames=new Map(grades.map(item=>[item.id,item.name]));
    const gradeName=item=>String(item.grade_name||gradeNames.get(item.grade_id)||'');
    const gradeShape=value=>String(value).normalize('NFKC').replace(/\d+|[零〇一二两三四五六七八九十百]+/g,'');
    return [...classes].sort((a,b)=>{
      const ga=gradeName(a),gb=gradeName(b),gradeDiff=compareOrdinal(namedOrdinal(ga,'grade'),namedOrdinal(gb,'grade'));
      if(gradeDiff)return gradeDiff;
      const gradeType=collator.compare(gradeShape(ga),gradeShape(gb));if(gradeType)return gradeType;
      const classDiff=compareOrdinal(namedOrdinal(a.name,'class'),namedOrdinal(b.name,'class'));
      if(classDiff)return classDiff;
      return collator.compare(String(a.name||''),String(b.name||''))||collator.compare(ga,gb)||collator.compare(String(a.id||''),String(b.id||''));
    });
  }
  root.WswyClassOrder={sort,sortGrades};
})(globalThis);
