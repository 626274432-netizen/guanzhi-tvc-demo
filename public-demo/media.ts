const wrap=(c:CanvasRenderingContext2D,text:string,width:number)=>{const lines:string[]=[];let line='';for(const ch of Array.from(text.slice(0,180))){if(c.measureText(line+ch).width>width){lines.push(line);line='';}line+=ch;}if(line)lines.push(line);return lines;};
export async function poster(input:any,reference?:Blob){
 const [w,h]=input.size.split('x').map(Number),canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
 const c=canvas.getContext('2d')!;const g=c.createLinearGradient(0,0,w,h);g.addColorStop(0,'#063354');g.addColorStop(1,'#269ed2');c.fillStyle=g;c.fillRect(0,0,w,h);c.fillStyle='#ffffff15';c.beginPath();c.arc(w*.82,h*.18,w*.44,0,Math.PI*2);c.fill();
 c.fillStyle='#b5e9ff';c.font=`${w*.025}px sans-serif`;c.fillText('GUANZHI · CREATIVE STUDIO',w*.07,h*.12);
 c.fillStyle='white';c.font=`600 ${Math.max(20,w*.043)}px sans-serif`;wrap(c,input.prompt,w*.85).slice(0,8).forEach((t,i)=>c.fillText(t,w*.07,h*.25+i*w*.065));
 if(reference){const bitmap=await createImageBitmap(reference);const scale=Math.min(w*.4/bitmap.width,h*.28/bitmap.height);c.drawImage(bitmap,w*.54,h*.58,bitmap.width*scale,bitmap.height*scale);bitmap.close();}
 c.fillStyle='white';c.font=`${Math.max(16,w*.027)}px sans-serif`;c.fillText('DEMO SAMPLE · '+(input.operation||'generate'),w*.07,h*.9);c.font=`${Math.max(13,w*.019)}px sans-serif`;c.fillText('浏览器演示 · 非 AI 生成 · 不产生费用',w*.07,h*.95);
 return await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('无法保存演示图片')),'image/png'));
}
export async function video(input:any,reference?:Blob,onProgress?:(s:string)=>void){
 if(!window.MediaRecorder)throw Error('此浏览器不支持本地演示录像，请使用新版 Chrome 或 Edge');
 let ratio=input.ratio==='adaptive'?'16:9':input.ratio;
 if(input.ratio==='adaptive'&&reference){const img=await createImageBitmap(reference);ratio=img.width+':'+img.height;img.close();}
 const [rw,rh]=ratio.split(':').map(Number),edge=input.resolution==='2K'?2048:768;
 const w=rw>=rh?Math.round(edge*rw/rh/2)*2:edge,h=rw>=rh?edge:Math.round(edge*rh/rw/2)*2;
 const image=await createImageBitmap(await poster({size:`${w}x${h}`,prompt:input.prompt,operation:input.mode},reference));
 const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;const c=canvas.getContext('2d')!;
 const stream=canvas.captureStream(24),mime=['video/webm;codecs=vp9','video/webm;codecs=vp8','video/mp4'].find(m=>MediaRecorder.isTypeSupported(m));if(!mime)throw Error('浏览器不支持演示视频编码');
 const rec=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:1500000});const chunks:BlobPart[]=[];
 return await new Promise<Blob>((resolve,reject)=>{let timer:ReturnType<typeof setInterval>;const stop=()=>{clearInterval(timer);stream.getTracks().forEach(t=>t.stop());image.close();};rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};rec.onerror=()=>{stop();reject(Error('浏览器演示录像失败'))};rec.onstop=()=>{stop();onProgress?.('saving');resolve(new Blob(chunks,{type:mime.split(';')[0]}))};const start=performance.now();timer=setInterval(()=>{const elapsed=(performance.now()-start)/1000;c.drawImage(image,0,0);c.fillStyle='#75dbff';c.fillRect(0,h-8,w*Math.min(1,elapsed/input.duration),8);if(elapsed>=input.duration&&rec.state==='recording')rec.stop();},1000/24);c.drawImage(image,0,0);rec.start(1000);});
}
