// Called only from an explicit user action. The browser chooses the source.
// No media stream survives success, cancellation, or an error.
export async function captureStill():Promise<Blob> {
  if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('Screen capture is unavailable');
  const stream=await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});
  const video=document.createElement('video');
  try {
    video.srcObject=stream;
    video.muted=true;
    await video.play();
    if (!video.videoWidth || !video.videoHeight) throw new Error('No screen frame is available');
    if (video.videoWidth*video.videoHeight>32_000_000) throw new Error('Screen size exceeds capture limit');
    const canvas=document.createElement('canvas');
    canvas.width=video.videoWidth;
    canvas.height=video.videoHeight;
    const context=canvas.getContext('2d');
    if (!context) throw new Error('Image capture is unavailable');
    context.drawImage(video,0,0);
    const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error('Image conversion failed')),'image/png'));
    canvas.width=0;
    canvas.height=0;
    return blob;
  } finally {
    stream.getTracks().forEach(track=>track.stop());
    video.pause();
    video.srcObject=null;
  }
}
