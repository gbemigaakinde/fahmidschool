/**
 * The report card for the public result checker.
 *
 * SHEETS and the calculation functions are copied unchanged from print-results.html,
 * js/print-results.js, js/subject-names.js and js/report-freeze.js, so this card is
 * the same as the portal's. If the portal's card changes, copy the change here too.
 */

const SHEETS = `<div class="page-fit" id="page-fit">
<div class="doc" id="report-doc">

    <img class="watermark" id="report-watermark" src="IMG_4629.png" alt="" aria-hidden="true">

    <header class="doc-hd">
        <div class="doc-hd__logo">
            <img src="IMG_4629.png" alt="Fahmid Nursery and Primary School Logo">
        </div>
        <div class="doc-hd__id">
            <div class="doc-hd__name">Fahmid Nursery and Primary School</div>
            <div class="doc-hd__tagline">Academic Excellence; Our Duty, Our Right.</div>
            <div class="doc-hd__contact">
                <span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/></svg>18 Shittu Street, Adura Bus Stop, Lagos</span>
                <span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384"/></svg>+2348061427297</span>
                <span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7"/><rect x="2" y="4" width="20" height="16" rx="2"/></svg>info@fahmidschool.com.ng</span>
            </div>
        </div>
        <div class="doc-hd__right">
            <div class="doc-hd__doctitle" id="report-title">Academic Report Card</div>
            <div class="doc-hd__badge" id="header-term-badge">Termly Report</div>
            <div class="doc-hd__session" id="header-session">Session –</div>
        </div>
    </header>

    <div class="doc-body">

        <div class="profile">
            <div class="pf-main">
                <div class="pf-cell">
                    <span class="pf-cell__lbl">Pupil Name</span>
                    <span class="pf-cell__val" id="student-name">Loading…</span>
                </div>
                <div class="pf-cell">
                    <span class="pf-cell__lbl">Admission No.</span>
                    <span class="pf-cell__val" id="admission-no">Loading…</span>
                </div>
                <div class="pf-cell">
                    <span class="pf-cell__lbl">Class</span>
                    <span class="pf-cell__val" id="student-class">Loading…</span>
                </div>
                <div class="pf-cell">
                    <span class="pf-cell__lbl">Age</span>
                    <span class="pf-cell__val" id="student-age">Loading…</span>
                </div>
            </div>
            <div class="pf-att">
                <div class="pf-att__hd">Attendance</div>
                <div class="pf-att__cells">
                    <div class="pf-cell">
                        <span class="pf-cell__lbl">Times School Opened</span>
                        <span class="pf-cell__val" id="times-opened">–</span>
                    </div>
                    <div class="pf-cell">
                        <span class="pf-cell__lbl">Times Present</span>
                        <span class="pf-cell__val" id="times-present">–</span>
                    </div>
                    <div class="pf-cell">
                        <span class="pf-cell__lbl">Times Absent</span>
                        <span class="pf-cell__val" id="times-absent">–</span>
                    </div>
                </div>
            </div>
        </div>

        <div class="doc-main">

            <div class="col-main">
                <div class="section section--academic">
                    <div class="section__hd"><span class="section__title">Academic Performance</span></div>
                    <div class="ac-table-wrap">
                        <table class="ac-table">
                            <colgroup>
                                <col style="width:21%;">
                                <col style="width:7.5%;">
                                <col style="width:9.5%;">
                                <col style="width:8.5%;">
                                <col style="width:7.5%;">
                                <col style="width:6.5%;">
                                <col style="width:7%;">
                                <col style="width:7%;">
                                <col style="width:8.5%;">
                                <col style="width:6%;">
                                <col style="width:11%;">
                            </colgroup>
                            <thead>
                                <tr>
                                    <th rowspan="2">Subject</th>
                                    <th colspan="3" class="th-group">Continuous Assessment</th>
                                    <th rowspan="2">CA<span class="th-max">(40)</span></th>
                                    <th rowspan="2">Exam<span class="th-max">(60)</span></th>
                                    <th rowspan="2">Total<span class="th-max">(100)</span></th>
                                    <th rowspan="2">Class<br>Avg</th>
                                    <th rowspan="2">Pos.</th>
                                    <th rowspan="2">Grade</th>
                                    <th rowspan="2">Remark</th>
                                </tr>
                                <tr class="th-sub">
                                    <th>Assign<span class="th-max">(10)</span></th>
                                    <th>Mid-term<span class="th-max">(20)</span></th>
                                    <th>Project<span class="th-max">(10)</span></th>
                                </tr>
                            </thead>
                            <tbody id="academic-tbody">
                                <tr>
                                    <td colspan="11" style="text-align:center;padding:12px;color:var(--ink-3);">
                                        Loading results…
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>

            <aside class="col-side">

                <div class="section">
                    <div class="section__hd"><span class="section__title">Performance Summary</span></div>
                    <div class="sum-grid">
                        <div class="perf-row perf-row--wide">
                            <span class="perf-row__lbl">Total Score</span>
                            <span class="perf-row__val" id="perf-total">–</span>
                        </div>
                        <div class="perf-row">
                            <span class="perf-row__lbl">Subjects</span>
                            <span class="perf-row__val" id="perf-subjects">–</span>
                        </div>
                        <div class="perf-row">
                            <span class="perf-row__lbl">Average</span>
                            <span class="perf-row__val" id="perf-avg">–</span>
                        </div>
                        <div class="perf-row">
                            <span class="perf-row__lbl">Grade</span>
                            <span class="perf-row__val" id="perf-grade">–</span>
                        </div>
                        <div class="perf-row">
                            <span class="perf-row__lbl">Class Size</span>
                            <span class="perf-row__val" id="perf-class-size">–</span>
                        </div>
                    </div>
                </div>

                <div class="section section--grow">
                    <div class="section__hd">
                        <span class="section__title">Behavioral &amp; Affective Traits</span>
                    </div>
                    <div class="tr-grid">
                        <div class="tr-item"><span class="tr-item__lbl">Punctuality</span><span class="trait-value" id="trait-punctuality">–</span></div>
                        <div class="tr-item"><span class="tr-item__lbl">Neatness</span><span class="trait-value" id="trait-neatness">–</span></div>
                        <div class="tr-item"><span class="tr-item__lbl">Politeness</span><span class="trait-value" id="trait-politeness">–</span></div>
                        <div class="tr-item"><span class="tr-item__lbl">Honesty</span><span class="trait-value" id="trait-honesty">–</span></div>
                        <div class="tr-item"><span class="tr-item__lbl">Obedience</span><span class="trait-value" id="trait-obedience">–</span></div>
                        <div class="tr-item"><span class="tr-item__lbl">Cooperation</span><span class="trait-value" id="trait-cooperation">–</span></div>
                        <div class="tr-item"><span class="tr-item__lbl">Attentiveness</span><span class="trait-value" id="trait-attentiveness">–</span></div>
                        <div class="tr-item"><span class="tr-item__lbl">Leadership</span><span class="trait-value" id="trait-leadership">–</span></div>
                        <div class="tr-item"><span class="tr-item__lbl">Self Control</span><span class="trait-value" id="trait-selfcontrol">–</span></div>
                        <div class="tr-item"><span class="tr-item__lbl">Creativity</span><span class="trait-value" id="trait-creativity">–</span></div>
                    </div>
                </div>

                <div class="section section--grow">
                    <div class="section__hd">
                        <span class="section__title">Psychomotor Skills</span>
                    </div>
                    <div class="tr-grid">
                        <div class="tr-item"><span class="tr-item__lbl">Handwriting</span><span class="trait-value" id="skill-handwriting">–</span></div>
                        <div class="tr-item"><span class="tr-item__lbl">Drawing</span><span class="trait-value" id="skill-drawing">–</span></div>
                        <div class="tr-item"><span class="tr-item__lbl">Sports</span><span class="trait-value" id="skill-sports">–</span></div>
                        <div class="tr-item"><span class="tr-item__lbl">Craft Work</span><span class="trait-value" id="skill-craft">–</span></div>
                        <div class="tr-item"><span class="tr-item__lbl">Verbal</span><span class="trait-value" id="skill-verbal">–</span></div>
                        <div class="tr-item"><span class="tr-item__lbl">Coordination</span><span class="trait-value" id="skill-coordination">–</span></div>
                    </div>
                </div>

                <div class="key key--rating">
                    <span class="key__title">Rating Key</span>
                    <span class="key__item"><strong>5</strong><span class="lbl">Excellent</span></span>
                    <span class="key__item"><strong>4</strong><span class="lbl">Very Good</span></span>
                    <span class="key__item"><strong>3</strong><span class="lbl">Good</span></span>
                    <span class="key__item"><strong>2</strong><span class="lbl">Fair</span></span>
                    <span class="key__item"><strong>1</strong><span class="lbl">Poor</span></span>
                </div>
            </aside>
        </div>

        <div class="key">
            <span class="key__title">Grading System</span>
            <span class="key__item"><strong class="grade-A1">A1</strong><span class="rng">75–100</span><span class="lbl">Excellent</span></span>
            <span class="key__item"><strong class="grade-B2">B2</strong><span class="rng">70–74</span><span class="lbl">Very Good</span></span>
            <span class="key__item"><strong class="grade-B3">B3</strong><span class="rng">65–69</span><span class="lbl">Good</span></span>
            <span class="key__item"><strong class="grade-C4">C4</strong><span class="rng">60–64</span><span class="lbl">Credit</span></span>
            <span class="key__item"><strong class="grade-C5">C5</strong><span class="rng">55–59</span><span class="lbl">Credit</span></span>
            <span class="key__item"><strong class="grade-C6">C6</strong><span class="rng">50–54</span><span class="lbl">Credit</span></span>
            <span class="key__item"><strong class="grade-D7">D7</strong><span class="rng">45–49</span><span class="lbl">Pass</span></span>
            <span class="key__item"><strong class="grade-D8">D8</strong><span class="rng">40–44</span><span class="lbl">Pass</span></span>
            <span class="key__item"><strong class="grade-F9">F9</strong><span class="rng">0–39</span><span class="lbl">Fail</span></span>
        </div>

        <div class="bottom-strip">
            <div class="remark-blk">
                <div class="remark-blk__body">
                    <div class="remark-blk__lbl">Class Teacher's Remark</div>
                    <div class="remark-blk__txt" id="teacher-remark">–</div>
                </div>
                <div class="remark-blk__sig">
                    <img id="teacher-sig-img" class="sig-img sig-img--hidden" alt="Class Teacher's Signature">
                    <div class="sig-blk__line">Class Teacher's Signature</div>
                </div>
            </div>
            <div class="remark-blk remark-blk--head">
                <div class="remark-blk__body">
                    <div class="remark-blk__lbl">Head Teacher's Remark</div>
                    <div class="remark-blk__txt" id="head-remark">–</div>
                </div>
                <div class="remark-blk__sig">
                    <img id="headteacher-sig-img" class="sig-img sig-img--hidden" alt="Head Teacher's Signature">
                    <img id="headteacher-stamp-img" class="stamp-img stamp-img--hidden" alt="" aria-hidden="true">
                    <div class="sig-blk__line">Head Teacher's Signature</div>
                </div>
            </div>
            <div class="resumption-bar">
                <span class="resumption-bar__lbl">Next Term Resumes</span>
                <span class="resumption-bar__val" id="resumption-date">–</span>
            </div>
        </div>

    </div>

    <div class="doc-ft">
        <span class="doc-ft__txt">Official Academic Document — To verify this result, visit: <a href="https://www.fahmidschool.com.ng/check-result" style="color:var(--blue-deep);font-weight:700;text-decoration:underline;text-underline-offset:2px;">www.fahmidschool.com.ng/check-result</a></span>
    </div>

</div>
</div>

<div class="page-fit" id="cum-page-fit" hidden>
<div class="doc" id="cum-doc">

    <img class="watermark" src="IMG_4629.png" alt="" aria-hidden="true">

    <header class="doc-hd">
        <div class="doc-hd__logo">
            <img src="IMG_4629.png" alt="Fahmid Nursery and Primary School Logo">
        </div>
        <div class="doc-hd__id">
            <div class="doc-hd__name">Fahmid Nursery and Primary School</div>
            <div class="doc-hd__tagline">Academic Excellence; Our Duty, Our Right.</div>
            <div class="doc-hd__contact">
                <span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/></svg>18 Shittu Street, Adura Bus Stop, Lagos</span>
                <span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384"/></svg>+2348061427297</span>
                <span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7"/><rect x="2" y="4" width="20" height="16" rx="2"/></svg>info@fahmidschool.com.ng</span>
            </div>
        </div>
        <div class="doc-hd__right">
            <div class="doc-hd__doctitle">Cumulative Performance Report</div>
            <div class="doc-hd__badge">Whole Session</div>
            <div class="doc-hd__session" id="cum-session">Session –</div>
        </div>
    </header>

    <div class="doc-body">

        <div class="profile">
            <div class="pf-main">
                <div class="pf-cell"><span class="pf-cell__lbl">Pupil Name</span><span class="pf-cell__val" id="cum-name">–</span></div>
                <div class="pf-cell"><span class="pf-cell__lbl">Admission No.</span><span class="pf-cell__val" id="cum-adm">–</span></div>
                <div class="pf-cell"><span class="pf-cell__lbl">Class</span><span class="pf-cell__val" id="cum-class">–</span></div>
                <div class="pf-cell"><span class="pf-cell__lbl">Age</span><span class="pf-cell__val" id="cum-age">–</span></div>
            </div>
            <div class="pf-att">
                <div class="pf-att__hd">Session Attendance</div>
                <div class="pf-att__cells">
                    <div class="pf-cell"><span class="pf-cell__lbl">Times School Opened</span><span class="pf-cell__val" id="cum-opened">–</span></div>
                    <div class="pf-cell"><span class="pf-cell__lbl">Times Present</span><span class="pf-cell__val" id="cum-present">–</span></div>
                    <div class="pf-cell"><span class="pf-cell__lbl">Times Absent</span><span class="pf-cell__val" id="cum-absent">–</span></div>
                </div>
            </div>
        </div>

        <div class="doc-main">

            <div class="col-main">
                <div class="section section--academic">
                    <div class="section__hd">
                        <span class="section__title">Subject-by-Subject Performance Across the Session</span>
                        <span class="section__note" id="cum-basis"></span>
                    </div>
                    <div class="ac-table-wrap">
                        <table class="ac-table cum-table">
                            <colgroup>
                                <col style="width:24%;">
                                <col style="width:10%;">
                                <col style="width:10%;">
                                <col style="width:10%;">
                                <col style="width:13%;">
                                <col style="width:9%;">
                                <col style="width:14%;">
                                <col style="width:10%;">
                            </colgroup>
                            <thead>
                                <tr>
                                    <th style="text-align:left;padding-left:3mm;">Subject</th>
                                    <th>1st Term<span class="th-max">(100)</span></th>
                                    <th>2nd Term<span class="th-max">(100)</span></th>
                                    <th>3rd Term<span class="th-max">(100)</span></th>
                                    <th>Session Avg<span class="th-max">(100)</span></th>
                                    <th>Grade</th>
                                    <th>Remark</th>
                                    <th>Change<span class="th-max">(1st → 3rd)</span></th>
                                </tr>
                            </thead>
                            <tbody id="cum-tbody"></tbody>
                        </table>
                    </div>
                </div>
            </div>

            <aside class="col-side">

                <div class="section">
                    <div class="section__hd"><span class="section__title">Session Summary</span></div>
                    <div class="sum-grid sum-grid--4">
                        <div class="perf-row">
                            <span class="perf-row__lbl">Session Avg</span>
                            <span class="perf-row__val" id="cum-avg">–</span>
                        </div>
                        <div class="perf-row">
                            <span class="perf-row__lbl">Grade</span>
                            <span class="perf-row__val" id="cum-grade">–</span>
                        </div>
                        <div class="perf-row">
                            <span class="perf-row__lbl">Subjects</span>
                            <span class="perf-row__val" id="cum-subjects">–</span>
                        </div>
                        <div class="perf-row">
                            <span class="perf-row__lbl">Attendance</span>
                            <span class="perf-row__val" id="cum-att-pct">–</span>
                        </div>
                    </div>
                </div>

                <div class="section section--grow">
                    <div class="section__hd">
                        <span class="section__title">Average by Term</span>
                        <span class="section__note">out of 100</span>
                    </div>
                    <div class="bars" id="cum-bars"></div>
                </div>

                <div class="section section--grow">
                    <div class="section__hd"><span class="section__title">Highlights of the Session</span></div>
                    <div class="hl-list">
                        <div class="hl-row"><span class="hl-row__lbl">Strongest Term</span><span class="hl-row__val" id="cum-strongest">–</span></div>
                        <div class="hl-row"><span class="hl-row__lbl">Weakest Term</span><span class="hl-row__val" id="cum-weakest">–</span></div>
                        <div class="hl-row"><span class="hl-row__lbl">Overall Progress</span><span class="hl-row__val" id="cum-progress">–</span></div>
                        <div class="hl-row"><span class="hl-row__lbl">Best Subject</span><span class="hl-row__val" id="cum-best">–</span></div>
                        <div class="hl-row"><span class="hl-row__lbl">Most Improved</span><span class="hl-row__val" id="cum-improved">–</span></div>
                        <div class="hl-row"><span class="hl-row__lbl">Needs Attention</span><span class="hl-row__val" id="cum-weak">–</span></div>
                    </div>
                </div>

            </aside>
        </div>

        <div class="key">
            <span class="key__title">Grading System</span>
            <span class="key__item"><strong class="grade-A1">A1</strong><span class="rng">75–100</span><span class="lbl">Excellent</span></span>
            <span class="key__item"><strong class="grade-B2">B2</strong><span class="rng">70–74</span><span class="lbl">Very Good</span></span>
            <span class="key__item"><strong class="grade-B3">B3</strong><span class="rng">65–69</span><span class="lbl">Good</span></span>
            <span class="key__item"><strong class="grade-C4">C4</strong><span class="rng">60–64</span><span class="lbl">Credit</span></span>
            <span class="key__item"><strong class="grade-C5">C5</strong><span class="rng">55–59</span><span class="lbl">Credit</span></span>
            <span class="key__item"><strong class="grade-C6">C6</strong><span class="rng">50–54</span><span class="lbl">Credit</span></span>
            <span class="key__item"><strong class="grade-D7">D7</strong><span class="rng">45–49</span><span class="lbl">Pass</span></span>
            <span class="key__item"><strong class="grade-D8">D8</strong><span class="rng">40–44</span><span class="lbl">Pass</span></span>
            <span class="key__item"><strong class="grade-F9">F9</strong><span class="rng">0–39</span><span class="lbl">Fail</span></span>
        </div>

        <div class="sign-strip">
            <div class="remark-blk">
                <div class="remark-blk__sig">
                    <img id="cum-teacher-sig-img" class="sig-img sig-img--hidden" alt="Class Teacher's Signature">
                    <div class="sig-blk__line">Class Teacher's Signature</div>
                </div>
            </div>
            <div class="remark-blk remark-blk--head">
                <div class="remark-blk__sig">
                    <img id="cum-headteacher-sig-img" class="sig-img sig-img--hidden" alt="Head Teacher's Signature">
                    <img id="cum-headteacher-stamp-img" class="stamp-img stamp-img--hidden" alt="" aria-hidden="true">
                    <div class="sig-blk__line">Head Teacher's Signature</div>
                </div>
            </div>
            <div class="resumption-bar">
                <span class="resumption-bar__lbl">Next Term Resumes</span>
                <span class="resumption-bar__val" id="cum-resumption">–</span>
            </div>
        </div>

    </div>

    <div class="doc-ft">
        <span class="doc-ft__txt">Cumulative performance report — Fahmid Nursery and Primary School</span>
    </div>

</div>
</div>`;

const TERM_LIST  = ['First Term', 'Second Term', 'Third Term'];
const TERM_SHORT = { 'First Term': '1st Term', 'Second Term': '2nd Term', 'Third Term': '3rd Term' };
function round1(n) { return Math.round(n * 10) / 10; }
function fmt1(n)   { return (Math.round(n * 10) / 10).toFixed(1); }
function abbreviateSubject(name) {
    if (!name) return '-';

    // "&" and "and" are treated as the same word.
    const cleanName = name.trim().toLowerCase().replace(/&/g, ' and ').replace(/\s+/g, ' ');

    const abbr = {
        'christian religious knowledge': 'C.R.K',
        'christian religious studies':   'C.R.S',
        'islamic religious knowledge':   'I.R.K',
        'islamic religious studies':     'I.R.S',
        'social studies':                'Social Studies',
        'physical and health education': 'P.H.E',
        'physical education':            'Phys. Edu.',
        'health education':              'Health Edu.',
        'cultural and creative art':     'Cul. & Creative Art',
        'cultural and creative arts':    'Cul. & Creative Art',
        'religious and value education':  'Rel. & Values Edu.',
        'religious and values education': 'Rel. & Values Edu.',
        'creative arts':                 'Creative Arts',
        'basic science and technology':  'Basic Sci. & Tech.',
        'basic science':                 'Basic Science',
        'basic technology':              'Basic Tech.',
        'agricultural science':          'Agric. Science',
        'computer studies':              'Computer Stud.',
        'information technology':        'ICT',
        'civic education':               'Civic Edu.',
        'home economics':                'Home Econ.',
        'vocational aptitude':           'Vocational Apt.',
        'quantitative reasoning':        'Quant. Reasoning',
        'verbal reasoning':              'Verbal Reasoning',
        'literature in english':         'Literature',
        'business studies':              'Business Stud.'
    };

    if (abbr[cleanName]) return abbr[cleanName];

    // Cut off anything else that is still too long.
    if (name.length > 26) {
        return name.substring(0, 23) + '...';
    }

    return name;
}

function escapeHtml(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(s) {
    return escapeHtml(s).replace(/"/g, '&quot;');
}

function normaliseSubject(name) {
    return (name || '').trim().toLowerCase();
}

function getModalClassSize(results) {
    const freq = {};
    results.forEach(r => {
        if (r.classSize != null) {
            freq[r.classSize] = (freq[r.classSize] || 0) + 1;
        }
    });
    const entries = Object.entries(freq);
    if (entries.length === 0) return null;
    entries.sort((a, b) => b[1] - a[1]);
    return Number(entries[0][0]);
}

function getGrade(score) {
    if (score >= 75) return 'A1';
    if (score >= 70) return 'B2';
    if (score >= 65) return 'B3';
    if (score >= 60) return 'C4';
    if (score >= 55) return 'C5';
    if (score >= 50) return 'C6';
    if (score >= 45) return 'D7';
    if (score >= 40) return 'D8';
    return 'F9';
}

function getRemark(score) {
    if (score >= 75) return 'Excellent';
    if (score >= 70) return 'Very Good';
    if (score >= 65) return 'Good';
    if (score >= 60) return 'Credit';
    if (score >= 50) return 'Credit';
    if (score >= 45) return 'Pass';
    if (score >= 40) return 'Pass';
    return 'Fail';
}

function signed(n) {
    const v = Math.round(n);
    if (v > 0) return `+${v}`;
    if (v < 0) return `−${Math.abs(v)}`;
    return '0';
}

function buildCumulativeModel(byTerm, attDocs) {
    // --- per-term averages ---------------------------------------
    const termAvg = {};
    const termsWithData = [];
    TERM_LIST.forEach(t => {
        const rows = byTerm[t];
        if (rows.length) {
            termAvg[t] = rows.reduce((a, r) => a + r.total, 0) / rows.length;
            termsWithData.push(t);
        } else {
            termAvg[t] = null;
        }
    });

    // --- per-subject across the terms ----------------------------
    const map = new Map();
    TERM_LIST.forEach(t => {
        byTerm[t].forEach(r => {
            const key = normaliseSubject(r.subject);
            if (!map.has(key)) map.set(key, { name: r.subject, scores: {} });
            map.get(key).scores[t] = r.total;
        });
    });

    const subjects = Array.from(map.values()).map(sub => {
        const got = TERM_LIST.filter(t => typeof sub.scores[t] === 'number');
        const avg = got.reduce((a, t) => a + sub.scores[t], 0) / got.length;
        const first = sub.scores['First Term'];
        const third = sub.scores['Third Term'];
        const change = (typeof first === 'number' && typeof third === 'number') ? third - first : null;
        return {
            name:   sub.name,
            label:  abbreviateSubject(sub.name),
            t1: first, t2: sub.scores['Second Term'], t3: third,
            avg, grade: getGrade(avg), remark: getRemark(avg), change
        };
    }).sort((a, b) => a.label.localeCompare(b.label));

    // --- session-level figures -----------------------------------
    const sessionAvg = termsWithData.reduce((a, t) => a + termAvg[t], 0) / termsWithData.length;

    let strongest = null, weakest = null;
    termsWithData.forEach(t => {
        if (strongest === null || termAvg[t] > termAvg[strongest]) strongest = t;
        if (weakest   === null || termAvg[t] < termAvg[weakest])   weakest   = t;
    });
    const allEqual = termsWithData.length < 2 ||
        round1(termAvg[strongest]) === round1(termAvg[weakest]);

    let progress = null;
    if (termAvg['First Term'] !== null && termAvg['Third Term'] !== null) {
        progress = termAvg['Third Term'] - termAvg['First Term'];
    }

    let best = null, worst = null, improved = null;
    subjects.forEach(s => {
        if (best === null  || s.avg > best.avg)  best = s;
        if (worst === null || s.avg < worst.avg) worst = s;
        if (s.change !== null && s.change > 0 && (improved === null || s.change > improved.change)) improved = s;
    });

    // --- session attendance --------------------------------------
    let opened = 0, present = 0, absent = 0, attSeen = false;
    attDocs.forEach(d => {
        if (!d) return;
        if (typeof d.timesOpened  === 'number') { opened  += d.timesOpened;  attSeen = true; }
        if (typeof d.timesPresent === 'number') { present += d.timesPresent; attSeen = true; }
        if (typeof d.timesAbsent  === 'number') { absent  += d.timesAbsent;  attSeen = true; }
    });

    return {
        termAvg, termsWithData, subjects, sessionAvg,
        strongest, weakest, allEqual, progress, best, worst, improved,
        attendance: attSeen ? { opened, present, absent } : null
    };
}

  /* The age is written in Roman numerals on the report card (9 -> "IX years").
     Roman numerals have no zero and no fractions, so anything that is not a whole
     number from 1 to 3999 is shown as plain digits instead; no age at all shows "-". */
  function toRoman(n) {
    var out = '', map = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
                         [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
    map.forEach(function (p) { while (n >= p[0]) { out += p[1]; n -= p[0]; } });
    return out;
  }
  function ageText(age) {
    if (typeof age !== 'number' || !isFinite(age)) return '-';
    var shown = (Number.isInteger(age) && age >= 1 && age <= 3999) ? toRoman(age) : String(age);
    return shown + (age === 1 ? ' year' : ' years');
  }

  function formatResumption(v) {
    var date = null;
    if (v && typeof v.toDate === 'function') date = v.toDate();
    else if (v instanceof Date) date = v;
    else if (typeof v === 'string' && v.trim()) return v.trim();
    if (!date || isNaN(date)) return '-';
    var d = date.getDate();
    var months = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
      'August', 'September', 'October', 'November', 'December'];
    var suffix = d === 1 || d === 21 || d === 31 ? 'st' : d === 2 || d === 22 ? 'nd' :
      d === 3 || d === 23 ? 'rd' : 'th';
    return d + suffix + ' ' + months[date.getMonth()] + ', ' + date.getFullYear();
  }

/* Puts content inside the element with this id (the server's version of textContent). */
function fill(html, id, content) {
  const re = new RegExp('(<(\\w+)\\b[^>]*\\bid="' + id + '"[^>]*>)[\\s\\S]*?(</\\2>)');
  return html.replace(re, (m, open, tag, close) => open + content + close);
}
const text = v => escapeHtml(v === undefined || v === null ? '-' : v);
function gradeTile(html, id, grade) {
  return fill(html, id, grade).replace(new RegExp('class="perf-row__val"(?= id="' + id + '")'), 'class="perf-row__val grade-' + grade + '"');
}

/* Same output as renderModel() and renderResults() in js/print-results.js */
function renderMain(html, model) {
  const st = model.student || {};
  const values = {
    'student-name': st.name || '-', 'student-age': ageText(st.age),
    'admission-no': st.admissionNo || '-', 'student-class': st.className || '-',
    'header-term-badge': model.term, 'header-session': 'Session: ' + model.session,
    'resumption-date': model.resumption || '-'
  };
  const a = model.attendance || {};
  [['times-opened', a.timesOpened], ['times-present', a.timesPresent], ['times-absent', a.timesAbsent]]
    .forEach(([id, v]) => { values[id] = typeof v === 'number' ? v : '-'; });

  ['punctuality', 'neatness', 'politeness', 'honesty', 'obedience', 'cooperation', 'attentiveness', 'leadership', 'selfcontrol', 'creativity']
    .forEach(k => { values['trait-' + k] = '-'; });
  ['handwriting', 'drawing', 'sports', 'craft', 'verbal', 'coordination'].forEach(k => { values['skill-' + k] = '-'; });
  Object.entries(model.traits || {}).forEach(([k, v]) => { values['trait-' + k.toLowerCase()] = v !== null && v !== undefined ? v : '-'; });
  Object.entries(model.skills || {}).forEach(([k, v]) => { values['skill-' + k.toLowerCase()] = v !== null && v !== undefined ? v : '-'; });
  const rm = model.remarks || {};
  values['teacher-remark'] = rm.teacher || '-';
  values['head-remark'] = rm.head || '-';

  const results = model.rows.slice().sort((x, y) => x.subject.localeCompare(y.subject));
  let totalScore = 0;
  const rows = results.map(r => {
    const score = r.caScore + r.examScore;
    totalScore += score;
    const show = v => v !== null && v !== undefined ? text(v) : '–';
    let posDisplay = '–';
    if (r.position !== null && r.position !== undefined && r.classSize !== null && r.classSize !== undefined) {
      const suffix = r.position === 1 ? 'st' : r.position === 2 ? 'nd' : r.position === 3 ? 'rd' : 'th';
      posDisplay = `${r.position}${suffix}/${r.classSize}`;
    }
    const classAvg = r.classAverage !== null && r.classAverage !== undefined ? Number(r.classAverage).toFixed(1) : '–';
    const grade = getGrade(score);
    return `
            <tr>
                <td title="${escapeAttr(r.subject)}">${escapeHtml(abbreviateSubject(r.subject))}</td>
                <td>${show(r.assignment)}</td>
                <td>${show(r.midterm)}</td>
                <td>${show(r.project)}</td>
                <td class="col-ca">${text(r.caScore)}</td>
                <td>${text(r.examScore)}</td>
                <td class="col-total">${text(score)}</td>
                <td>${classAvg}</td>
                <td class="col-pos">${posDisplay}</td>
                <td><span class="gchip grade-${grade}">${grade}</span></td>
                <td class="col-rmk">${getRemark(score)}</td>
            </tr>
        `;
  }).join('');

  const count = results.length;
  const average = count > 0 ? (totalScore / count).toFixed(1) : '0.0';
  const classSize = getModalClassSize(results);
  values['perf-total'] = `${totalScore} / ${count * 100}`;
  values['perf-subjects'] = count;
  values['perf-avg'] = `${average}%`;
  values['perf-class-size'] = classSize !== null ? classSize : '–';

  Object.keys(values).forEach(id => { html = fill(html, id, text(values[id])); });
  html = fill(html, 'academic-tbody', rows);
  return gradeTile(html, 'perf-grade', getGrade(parseFloat(average)));
}

/* Same output as renderCumulative() in js/print-results.js (third term only) */
function renderCumulative(html, model) {
  const c = model.cumulative;
  if (model.term !== 'Third Term' || !c || !c.byTerm || !(c.byTerm['Third Term'] || []).length) return html;
  const m = buildCumulativeModel(c.byTerm, c.attendance || []);
  if (!m) return html;
  html = html.replace('id="cum-page-fit" hidden', 'id="cum-page-fit"');

  const st = model.student || {};
  const set = (id, v) => { html = fill(html, id, text(v)); };
  set('cum-name', st.name || '-');
  set('cum-adm', st.admissionNo || '-');
  set('cum-class', st.className || '-');
  set('cum-age', ageText(st.age));
  set('cum-session', 'Session: ' + model.session);
  set('cum-resumption', model.resumption || '-');
  set('cum-basis', m.termsWithData.length === 3 ? 'Based on all 3 terms' : `Based on ${m.termsWithData.length} of 3 terms`);

  html = fill(html, 'cum-tbody', m.subjects.map(s => {
    const cell = v => (typeof v === 'number' ? v : '–');
    return `
            <tr>
                <td title="${escapeAttr(s.name)}">${escapeHtml(s.label)}</td>
                <td>${cell(s.t1)}</td>
                <td>${cell(s.t2)}</td>
                <td>${cell(s.t3)}</td>
                <td class="col-total">${fmt1(s.avg)}</td>
                <td><span class="gchip grade-${s.grade}">${s.grade}</span></td>
                <td class="col-rmk">${s.remark}</td>
                <td class="col-chg">${s.change === null ? '–' : signed(s.change)}</td>
            </tr>
        `;
  }).join(''));

  set('cum-avg', `${fmt1(m.sessionAvg)}%`);
  set('cum-subjects', m.subjects.length);
  html = gradeTile(html, 'cum-grade', getGrade(m.sessionAvg));
  const a = m.attendance;
  set('cum-opened', a ? a.opened : '–');
  set('cum-present', a ? a.present : '–');
  set('cum-absent', a ? a.absent : '–');
  set('cum-att-pct', a && a.opened > 0 ? `${fmt1((a.present / a.opened) * 100)}%` : '–');

  html = fill(html, 'cum-bars', TERM_LIST.map(t => {
    const v = m.termAvg[t];
    const isBest = !m.allEqual && t === m.strongest;
    const h = v === null ? 0 : Math.max(2, Math.min(100, v));
    return `
            <div class="bar${isBest ? ' is-best' : ''}">
                <div class="bar__val">${v === null ? '–' : fmt1(v) + '%'}</div>
                <div class="bar__track"><div class="bar__fill" style="height:${h}%"></div></div>
                <div class="bar__lbl">${TERM_SHORT[t]}</div>
                <div class="bar__tag">${isBest ? 'Strongest' : '&nbsp;'}</div>
            </div>`;
  }).join(''));

  const two = (main, detail) => `${escapeHtml(main)}<span class="hl-row__sub">${escapeHtml(detail)}</span>`;
  const put = (id, v) => { html = fill(html, id, v); };
  if (m.allEqual) {
    put('cum-strongest', m.termsWithData.length < 2
      ? two(TERM_SHORT[m.strongest], `${fmt1(m.termAvg[m.strongest])}% (only term on record)`)
      : two('Consistent', 'same average every term'));
    put('cum-weakest', '–');
  } else {
    put('cum-strongest', two(TERM_SHORT[m.strongest], `${fmt1(m.termAvg[m.strongest])}%`));
    put('cum-weakest', two(TERM_SHORT[m.weakest], `${fmt1(m.termAvg[m.weakest])}%`));
  }
  if (m.progress === null) put('cum-progress', '–');
  else if (Math.abs(m.progress) < 0.5) put('cum-progress', two('Steady', 'same as 1st term'));
  else put('cum-progress', two(m.progress > 0 ? 'Improved' : 'Declined',
    `${m.progress > 0 ? '+' : '−'}${fmt1(Math.abs(m.progress))} pts vs 1st term`));
  put('cum-best', m.best ? two(m.best.label, `${fmt1(m.best.avg)}% · ${m.best.grade}`) : '–');
  put('cum-weak', m.subjects.length > 1 ? two(m.worst.label, `${fmt1(m.worst.avg)}% · ${m.worst.grade}`) : '–');
  put('cum-improved', m.improved ? two(m.improved.label, `${signed(m.improved.change)} marks`) : '–');
  return html;
}

/* The finished sheet(s). "signatures" holds image data URLs, or null for none. */
export function reportSheets(site, model, signatures) {
  let html = renderCumulative(renderMain(SHEETS, model), model);
  html = html.split('src="IMG_4629.png"').join('src="' + escapeAttr(site) + '/IMG_4629.png"');
  const sig = (id, src) => {
    if (!src) return;
    html = html.replace(new RegExp('<img id="' + id + '" class="sig-img sig-img--hidden"'),
      () => `<img id="${id}" class="sig-img sig-img--hidden" data-sig="${escapeAttr(src)}"`);
  };
  ['teacher-sig-img', 'cum-teacher-sig-img'].forEach(id => sig(id, signatures.teacher));
  ['headteacher-sig-img', 'cum-headteacher-sig-img'].forEach(id => sig(id, signatures.head));
  return html;
}

export { formatResumption };
