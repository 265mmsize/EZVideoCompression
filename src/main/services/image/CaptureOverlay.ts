import { z } from 'zod';
import { BrowserWindow, nativeImage, screen, type NativeImage } from 'electron';
import type { CaptureOptions } from '../../../shared/capture';
import { AppError } from '../AppError';

/** A frozen screenshot, not a page with access to the application or filesystem. */
export async function selectCaptureRegion(
  image: NativeImage,
  displayId: string | undefined,
  options: CaptureOptions,
  signal: AbortSignal,
  units: { x: number; y: number; width: number; height: number }[] = [],
  selected?: (rect: { x: number; y: number; width: number; height: number }) => void,
): Promise<NativeImage> {
  const size = image.getSize();
  if (size.width * size.height > 32_000_000)
    throw new AppError('CAPTURE_FAILED', '영역 캡처는 최대 3,200만 픽셀까지 지원합니다.');
  const display =
    screen.getAllDisplays().find((d) => String(d.id) === displayId) ?? screen.getPrimaryDisplay();
  const win = new BrowserWindow({
    ...display.bounds,
    frame: false,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      partition: 'capture-overlay-local',
      backgroundThrottling: false,
    },
  });
  win.webContents.session.webRequest.onBeforeRequest((d, done) =>
    done({ cancel: !d.url.startsWith('data:') && d.url !== 'about:blank' }),
  );
  win.webContents.session.setPermissionRequestHandler((_w, _p, done) => done(false));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  const close = () => {
    if (!win.isDestroyed()) win.destroy();
  };
  signal.addEventListener('abort', close, { once: true });
  const timer = setTimeout(close, 180_000);
  try {
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(OVERLAY));
    await win.webContents.executeJavaScript(
      `window.startCapture(${JSON.stringify(image.toDataURL())},${JSON.stringify(options)},${JSON.stringify(units)})`,
    );
    if (signal.aborted) throw new AppError('CANCELLED');
    win.setBounds(display.bounds);
    win.show();
    win.focus();
    const checkCancelled = () => {
      if (signal.aborted) throw new AppError('CANCELLED');
    };
    while (!win.isDestroyed()) {
      checkCancelled();
      const result: unknown = await win.webContents.executeJavaScript('window.captureResult');
      if (result === null) throw new AppError('CANCELLED');
      const parsed = z
        .object({
          data: z.string().max(180_000_000).startsWith('data:image/png;base64,'),
          rect: z.object({
            x: z.number().int().min(0),
            y: z.number().int().min(0),
            width: z.number().int().min(2),
            height: z.number().int().min(2),
          }),
        })
        .safeParse(result);
      if (parsed.success) {
        const { data, rect } = parsed.data;
        if (rect.x + rect.width > size.width || rect.y + rect.height > size.height)
          throw new AppError('CAPTURE_FAILED');
        selected?.(rect);
        return nativeImage.createFromDataURL(data);
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new AppError('CANCELLED');
  } catch (error) {
    if (signal.aborted) throw new AppError('CANCELLED');
    throw error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', close);
    close();
  }
}

const OVERLAY = `<!doctype html><html lang="ko"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'"><style>
*{box-sizing:border-box}body{margin:0;overflow:hidden;background:#000;cursor:crosshair;font:13px 'Malgun Gothic',sans-serif;color:white}canvas{position:absolute;inset:0;width:100%;height:100%}#help{position:fixed;top:16px;left:50%;transform:translateX(-50%);background:#171923ee;padding:12px 18px;border-radius:10px;pointer-events:none;white-space:nowrap}#pixel{position:fixed;bottom:16px;left:16px;background:#171923ee;padding:10px;border-radius:8px;pointer-events:none}#lens{position:fixed;right:16px;bottom:16px;width:120px;height:120px;border:2px solid white;image-rendering:pixelated;pointer-events:none}
</style><canvas id="view"></canvas><canvas id="lens" width="120" height="120"></canvas><div id="help"></div><div id="pixel"></div><script>
window.captureResult=undefined;window.startCapture=async function(src,opt,units){
const img=new Image();img.src=src;await img.decode();const view=document.querySelector('#view'),ctx=view.getContext('2d'),lens=document.querySelector('#lens').getContext('2d'),help=document.querySelector('#help'),pixel=document.querySelector('#pixel');
view.width=img.width;view.height=img.height;const base=document.createElement('canvas');base.width=img.width;base.height=img.height;const bc=base.getContext('2d',{willReadFrequently:true});bc.drawImage(img,0,0);let rect=null,start=null,points=[],mouse={x:0,y:0};
help.textContent=opt.mode==='unit'?'컨트롤 위에 마우스를 올리고 클릭 · Esc 취소':opt.mode==='polygon'?'점을 클릭 · 두 번 클릭/Enter 확정 · Backspace 마지막 점 취소 · Esc 취소':opt.mode==='fixed'?'마우스로 위치 지정 · 클릭/Enter 캡처 · 방향키 1px/Shift 10px · Esc 취소':'드래그로 영역 선택 · Enter 확정 · 방향키 이동 · Shift 정사각형 · Esc 취소';
function pos(e){return{x:Math.max(0,Math.min(img.width-1,Math.round(e.clientX/innerWidth*img.width))),y:Math.max(0,Math.min(img.height-1,Math.round(e.clientY/innerHeight*img.height)))}}
function redraw(){ctx.drawImage(img,0,0);ctx.fillStyle='#0007';ctx.fillRect(0,0,img.width,img.height);ctx.save();ctx.beginPath();if(opt.mode==='polygon'&&points.length){ctx.moveTo(points[0].x,points[0].y);points.slice(1).forEach(p=>ctx.lineTo(p.x,p.y));ctx.lineTo(mouse.x,mouse.y);ctx.closePath()}else if(rect)ctx.rect(rect.x,rect.y,rect.w,rect.h);ctx.clip();ctx.drawImage(img,0,0);ctx.restore();ctx.strokeStyle=opt.guideColor;ctx.lineWidth=Math.max(1,img.width/innerWidth*2);if(opt.mode==='polygon'&&points.length){ctx.beginPath();ctx.moveTo(points[0].x,points[0].y);points.slice(1).forEach(p=>ctx.lineTo(p.x,p.y));ctx.lineTo(mouse.x,mouse.y);ctx.stroke()}else if(rect)ctx.strokeRect(rect.x,rect.y,rect.w,rect.h);const rgb=bc.getImageData(mouse.x,mouse.y,1,1).data;pixel.textContent='X '+mouse.x+' Y '+mouse.y+' · #'+Array.from(rgb).slice(0,3).map(v=>v.toString(16).padStart(2,'0')).join('')+(rect?' · '+rect.w+' × '+rect.h:'');lens.imageSmoothingEnabled=false;lens.drawImage(base,Math.max(0,mouse.x-6),Math.max(0,mouse.y-6),12,12,0,0,120,120);lens.strokeStyle='#ff3366';lens.strokeRect(55,55,10,10)}
function finish(){let box=rect;if(opt.mode==='polygon'){if(points.length<3)return;const xs=points.map(p=>p.x),ys=points.map(p=>p.y);box={x:Math.min(...xs),y:Math.min(...ys),w:Math.max(...xs)-Math.min(...xs),h:Math.max(...ys)-Math.min(...ys)}}if(!box||box.w<2||box.h<2)return;const out=document.createElement('canvas');out.width=box.w;out.height=box.h;const oc=out.getContext('2d');if(opt.mode==='polygon'){oc.beginPath();points.forEach((p,i)=>i?oc.lineTo(p.x-box.x,p.y-box.y):oc.moveTo(p.x-box.x,p.y-box.y));oc.closePath();oc.clip()}oc.drawImage(img,box.x,box.y,box.w,box.h,0,0,box.w,box.h);if(opt.border){oc.strokeStyle=opt.guideColor;oc.lineWidth=2;oc.strokeRect(1,1,box.w-2,box.h-2)}window.captureResult={data:out.toDataURL('image/png'),rect:{x:box.x,y:box.y,width:box.w,height:box.h}}}
view.onpointermove=e=>{mouse=pos(e);if(opt.mode==='unit'){const u=units.filter(r=>mouse.x>=r.x*img.width&&mouse.x<=(r.x+r.width)*img.width&&mouse.y>=r.y*img.height&&mouse.y<=(r.y+r.height)*img.height).sort((a,b)=>a.width*a.height-b.width*b.height)[0];rect=u?{x:Math.round(u.x*img.width),y:Math.round(u.y*img.height),w:Math.floor(u.width*img.width),h:Math.floor(u.height*img.height)}:null}else if(opt.mode==='fixed'){const w=Math.min(opt.width,img.width),h=Math.min(opt.height,img.height);rect={x:Math.min(mouse.x,img.width-w),y:Math.min(mouse.y,img.height-h),w,h}}else if(start){let dx=mouse.x-start.x,dy=mouse.y-start.y;if(e.shiftKey){const m=Math.min(Math.abs(dx),Math.abs(dy));dx=Math.sign(dx)*m;dy=Math.sign(dy)*m}rect={x:Math.min(start.x,start.x+dx),y:Math.min(start.y,start.y+dy),w:Math.abs(dx),h:Math.abs(dy)}}redraw()};
view.onpointerdown=e=>{if(e.button!==0)return;mouse=pos(e);if(opt.mode==='fixed'||opt.mode==='unit'){finish();return}if(opt.mode==='polygon'){points.push(mouse);redraw();return}start=mouse;view.setPointerCapture(e.pointerId)};view.onpointerup=()=>{start=null;redraw()};view.ondblclick=()=>finish();view.oncontextmenu=e=>{e.preventDefault();window.captureResult=null};onkeydown=e=>{if(e.key==='Escape')window.captureResult=null;if(e.key==='Enter'){e.preventDefault();finish()}if(e.key==='Backspace'){points.pop();redraw()}if(rect&&e.key.startsWith('Arrow')){e.preventDefault();const n=e.shiftKey?10:1;rect.x=Math.max(0,Math.min(img.width-rect.w,rect.x+(e.key==='ArrowLeft'?-n:e.key==='ArrowRight'?n:0)));rect.y=Math.max(0,Math.min(img.height-rect.h,rect.y+(e.key==='ArrowUp'?-n:e.key==='ArrowDown'?n:0)));redraw()}};if(opt.mode==='fixed')rect={x:0,y:0,w:Math.min(opt.width,img.width),h:Math.min(opt.height,img.height)};redraw();return true;
};</script></html>`;
