(()=>{if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
const io=new IntersectionObserver(l=>l.forEach(e=>e.target.classList.toggle('off',!e.isIntersecting)));document.querySelectorAll('main section').forEach(s=>io.observe(s));
if(!matchMedia('(hover: hover)').matches)return;
document.querySelectorAll('.slip,.clip,.card,.clock').forEach(el=>{el.classList.add('tilt');let f;
el.addEventListener('pointermove',e=>{cancelAnimationFrame(f);f=requestAnimationFrame(()=>{const r=el.getBoundingClientRect(),x=(e.clientX-r.left)/r.width-.5,y=(e.clientY-r.top)/r.height-.5;el.style.rotate=`${-y} ${x} 0 ${Math.hypot(x,y)*10}deg`})});
el.addEventListener('pointerleave',()=>{cancelAnimationFrame(f);el.style.rotate=''})})})()
