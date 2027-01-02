/* Bake the faint crest watermark into a pre-faded image once, so it
   prints identically in every browser (some ignore CSS opacity in print).
   Applies to every sheet; always centred on the page. */
(function () {
    var marks = document.querySelectorAll('.watermark');
    if (!marks.length) return;
    Array.prototype.forEach.call(marks, function (m) { m.style.opacity = '0.07'; }); // fallback
    var img = new Image();
    img.onload = function () {
        try {
            var c = document.createElement('canvas');
            c.width = 600; c.height = 600;
            var ctx = c.getContext('2d');
            ctx.globalAlpha = 0.075;
            ctx.drawImage(img, 0, 0, 600, 600);
            var url = c.toDataURL('image/png');
            Array.prototype.forEach.call(marks, function (m) { m.src = url; m.style.opacity = '1'; });
        } catch (e) { /* keep CSS-opacity fallback */ }
    };
    img.src = 'IMG_4629.png';
})();
