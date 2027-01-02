function handlePrint() {
    const btn = document.getElementById('print-btn');
    btn.disabled = true;
    btn.innerHTML = '<span style="display:inline-flex;align-items:center;gap:6px;"><span style="width:12px;height:12px;border:2px solid rgba(255,255,255,0.4);border-top-color:#fff;border-radius:50%;display:inline-block;animation:spin 0.7s linear infinite;"></span> Preparing…</span>';
    if (window.fitReportCard) window.fitReportCard();
    window.print();
    window.addEventListener('afterprint', function restoreBtn() {
        btn.disabled = false;
        btn.innerHTML = 'Print Report Card';
        window.removeEventListener('afterprint', restoreBtn);
    });
}
