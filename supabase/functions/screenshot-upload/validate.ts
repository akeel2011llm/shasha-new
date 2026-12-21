// Basic bounds and PNG structure check. This does not fully decode PNG data.
export function validatePng(bytes:Uint8Array):boolean {
 const signature=[137,80,78,71,13,10,26,10];
 if(bytes.length<45||bytes.length>5*1024*1024||!signature.every((v,i)=>bytes[i]===v))return false;
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(view.getUint32(8)!==13||view.getUint32(12)!==0x49484452)return false;
 const width=view.getUint32(16),height=view.getUint32(20);
 if(!width||!height||width*height>32_000_000)return false;
 let pos=8,sawData=false,sawEnd=false;
 while(pos+12<=bytes.length){
  const size=view.getUint32(pos),type=view.getUint32(pos+4),end=pos+12+size;
  if(end>bytes.length)return false;
  if(type===0x49444154)sawData=true;
  if(type===0x49454e44){if(size!==0||end!==bytes.length)return false;sawEnd=true;break;}
  pos=end;
 }
 return sawData&&sawEnd;
}
