// A scanned PDF page may contain two or three original answer sheets.
// Work only from a small luminance sample; return source-pixel crop rectangles.
export function timedPdfRegions(sample, sourceWidth, sourceHeight,
    {allowRotatedStacks=false,requireTripleGutters=false}={}) {
  const {data, width, height}=sample;
  const rows=new Uint16Array(height),columns=new Uint16Array(width);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const offset=(y*width+x)*4;
    const light=(data[offset]*3+data[offset+1]*6+data[offset+2])/10;
    if(light<205){rows[y]++;columns[x]++;}
  }
  const xInk=[],yInk=[];
  for(let x=0;x<width;x++)if(columns[x]>Math.max(3,height*.01))xInk.push(x);
  for(let y=0;y<height;y++)if(rows[y]>Math.max(3,width*.015))yInk.push(y);
  if(!xInk.length||!yInk.length)return [{left:0,top:0,width:sourceWidth,height:sourceHeight}];
  const x0=xInk[0],x1=xInk.at(-1),y0=yInk[0],y1=yInk.at(-1);
  const inkWidth=x1-x0,inkHeight=y1-y0;
  const mx=Math.max(3,Math.ceil(inkWidth*.04)),my=Math.max(3,Math.ceil(inkHeight*.04));
  const centralStart=Math.floor(x0+inkWidth*.45),centralEnd=Math.ceil(x0+inkWidth*.55);
  let longestGap=0,gap=0;
  for(let x=centralStart;x<=centralEnd;x++){
    // Handwriting can cross the gutter; it remains much sparser than either sheet.
    gap=columns[x]<=Math.max(6,inkHeight*.05)?gap+1:0;
    longestGap=Math.max(longestGap,gap);
  }
  const portraitSource=sourceWidth/sourceHeight<.95;
  const seam=(counts,around,extent)=>{
    const radius=Math.max(4,Math.ceil(extent*.035));
    const start=Math.max(0,Math.floor(around-radius)),end=Math.min(counts.length-1,Math.ceil(around+radius));
    const candidates=[];
    for(let i=start;i<=end;i++){
      const nearby=Array.from(counts.slice(Math.max(0,i-6),Math.min(counts.length,i+7)))
        .sort((a,b)=>a-b);
      candidates.push({at:i,count:counts[i],contrast:counts[i]-nearby[Math.floor(nearby.length/2)]});
    }
    const peak=candidates.sort((a,b)=>b.contrast-a.contrast||b.count-a.count||
      Math.abs(a.at-around)-Math.abs(b.at-around))[0];
    return peak.count>=5&&peak.contrast>=Math.max(5,counts.length*.02)?peak.at:null;
  };
  // A table border or a long stroke inside a two-page spread can look like a
  // three-page divider in the one-dimensional projection. A real divider has
  // a narrow, relatively empty gutter on both sides of the dark line. Compare
  // those shoulders with the printed content farther into both pages; this
  // also tolerates a slightly curved/dotted line and writing across it.
  const gutterContrast=(counts,at,extent)=>{
    const nearStart=Math.max(2,Math.round(extent*.008));
    const nearEnd=Math.max(nearStart+1,Math.round(extent*.022));
    const farStart=Math.max(nearEnd+2,Math.round(extent*.032));
    const farEnd=Math.max(farStart+1,Math.round(extent*.065));
    const average=(start,end)=>{
      let total=0,count=0;
      for(let i=Math.max(0,start);i<=Math.min(counts.length-1,end);i++){
        total+=counts[i];count++;
      }
      return count?total/count:0;
    };
    return (average(at-farEnd,at-farStart)+average(at+farStart,at+farEnd)-
      average(at-nearEnd,at-nearStart)-average(at+nearStart,at+nearEnd))/2;
  };
  const tripleColumns=portraitSource&&inkWidth/inkHeight>1.15&&inkWidth/inkHeight<1.95&&
    inkHeight/height<.72;
  const firstColumnSeam=tripleColumns?seam(columns,x0+inkWidth/3,inkWidth):null;
  const secondColumnSeam=tripleColumns?seam(columns,x0+inkWidth*2/3,inkWidth):null;
  const tripleRows=portraitSource&&inkWidth/inkHeight>.6&&inkWidth/inkHeight<.98&&
    inkHeight/height>.68;
  const firstRowSeam=tripleRows?seam(rows,y0+inkHeight/3,inkHeight):null;
  const secondRowSeam=tripleRows?seam(rows,y0+inkHeight*2/3,inkHeight):null;
  const twoUp=portraitSource&&inkWidth/inkHeight>1.15&&
    inkWidth/inkHeight<2.05&&inkHeight/height<.7&&longestGap>=3;
  const middleY=Math.floor((y0+y1)/2);
  const centerRows=Array.from({length:Math.ceil(inkHeight*.1)*2+1},(_,index)=>
    rows[Math.max(0,Math.min(height-1,middleY-Math.ceil(inkHeight*.1)+index))]);
  const twoStacked=allowRotatedStacks&&portraitSource&&inkWidth/inkHeight>.6&&
    inkWidth/inkHeight<.95&&inkHeight/height>.7&&
    inkWidth/(inkHeight/2)>1.25&&Math.min(...centerRows)<=Math.max(12,inkWidth*.08);
  const scaleX=sourceWidth/width,scaleY=sourceHeight/height;
  const rect=(left,right,topY=y0-my,bottomY=y1+my,rotation=0)=>{
    const x=Math.max(0,Math.floor(left*scaleX)),top=Math.max(0,Math.floor(topY*scaleY));
    const endX=Math.min(sourceWidth,Math.ceil(right*scaleX));
    const endY=Math.min(sourceHeight,Math.ceil(bottomY*scaleY));
    return {left:x,top,width:endX-x,height:endY-top,...(rotation?{rotation}:{})};
  };
  const hasTripleGutters=(a,b,counts,extent,orthogonalSize)=>{
    if(a===null||b===null||b-a<=extent*.25)return false;
    const first=gutterContrast(counts,a,extent),second=gutterContrast(counts,b,extent);
    const minimum=Math.max(4,orthogonalSize*.015);
    // One gutter may be covered by a long handwritten answer. The other must
    // then provide substantially stronger independent evidence of the layout.
    return (first>=minimum&&second>=minimum)||
      (Math.max(first,second)>=minimum*2.1&&Math.min(first,second)>=-minimum*1.7);
  };
  if(firstColumnSeam!==null&&secondColumnSeam!==null&&
      secondColumnSeam-firstColumnSeam>inkWidth*.25&&
      (!requireTripleGutters||hasTripleGutters(firstColumnSeam,secondColumnSeam,columns,inkWidth,height))){
    return [rect(x0-mx,firstColumnSeam+1),
      rect(firstColumnSeam-1,secondColumnSeam+1),
      rect(secondColumnSeam-1,x1+mx)];
  }
  if(firstRowSeam!==null&&secondRowSeam!==null&&
      secondRowSeam-firstRowSeam>inkHeight*.25&&
      (!requireTripleGutters||hasTripleGutters(firstRowSeam,secondRowSeam,rows,inkHeight,width))){
    return [rect(x0-mx,x1+mx,y0-my,firstRowSeam+1,270),
      rect(x0-mx,x1+mx,firstRowSeam-1,secondRowSeam+1,270),
      rect(x0-mx,x1+mx,secondRowSeam-1,y1+my,270)];
  }
  if(twoUp){
    const middle=Math.floor((x0+x1)/2);
    const split=Array.from({length:centralEnd-centralStart+1},(_,index)=>centralStart+index)
      .sort((a,b)=>columns[a]-columns[b]||Math.abs(a-middle)-Math.abs(b-middle))[0];
    return [rect(x0-mx,split),rect(split+1,x1+mx)];
  }
  if(twoStacked){
    const start=Math.max(y0,Math.floor(y0+inkHeight*.4));
    const end=Math.min(y1,Math.ceil(y0+inkHeight*.6));
    const split=Array.from({length:end-start+1},(_,index)=>start+index)
      .sort((a,b)=>rows[a]-rows[b]||Math.abs(a-middleY)-Math.abs(b-middleY))[0];
    return [rect(x0-mx,x1+mx,y0-my,split,270),
      rect(x0-mx,x1+mx,split+1,y1+my,270)];
  }
  return [rect(x0-mx,x1+mx)];
}
