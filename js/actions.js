/**
 * FAHMID SCHOOL - click, change, input and submit handling without inline code.
 *
 * The security header (vercel.json) does not allow onclick="..." style attributes,
 * so a button names its action instead:
 *
 *   <button data-on-click="showSection" data-args='["pupils"]'>
 *
 * In HTML built by JavaScript, write the arguments with actArgs(), which escapes them:
 *
 *   `<button data-on-click="editPupil" data-args="${actArgs(pupil.id)}">`
 *
 * "$this" and "$event" in the arguments stand for the element and the event.
 * Only the names listed here can run. A new action must be added to this file.
 */
(function () {
  'use strict';

  /* Functions of the same name defined by the page's own scripts. */
  var GLOBALS = (
    'addAnnouncement addCbtPassage addClass addManualOverride addSubject announceClassChanged ' +
    'announceWhenChanged applyBulkAction approveAllPendingPromotions approveAllPendingResults ' +
    'approvePromotion assignTeacherToClass backToProfile cancelAnnounceForm cancelPayment ' +
    'cancelPupilForm cancelTeacherForm cbtAddPart cbtClearAllQuestions cbtPassageTypeChanged ' +
    'cbtRefreshList cbtRefreshResults cbtSwitchQType cbtUpdateGapCount cbtUploadImage ' +
    'checkConnection clearResultsFilter closeAlumniRecord closePromotionDetailsModal ' +
    'closeSubjectAssignmentModal confirmStartNewSession confirmSubmit deleteAlumni ' +
    'deleteFeeStructure deleteItem demoLogout downloadAuditLog editFeeStructure editPupil ' +
    'editTeacher exportFinancialReport exportPupilResults exportPupilsToExcel exportPupilsToPDF ' +
    'exportTeachersPDF filterAlumni filterAuditLog filterPupils filterTeachers ' +
    'generateComprehensiveFinancialReport generatePupilCredentialsPDF goHome handlePrint ' +
    'handlePromotionOverride jumpToLesson launchCbt lnAdminApplyFilters lnAdminApproveNote ' +
    'lnAdminClearFilters lnAdminPrintNote lnAdminRejectNote lnAdminViewNote lnApplyFilters ' +
    'lnClearFilters lnCloseForm lnOpenEditForm lnOpenNewForm lnPrintNote lnSaveNote lnSubmitNote ' +
    'loadAdminAnnouncements loadAlumni loadAuditLog loadBulkTraitsTable loadCbtSection loadClasses ' +
    'loadCurrentSettings loadFeeBalance loadFeeStructures loadFilteredClasses loadFilteredPupils ' +
    'loadLessonNotesAdminSection loadLessonNotesSection loadMorePupilTests loadOutstandingFeesReport ' +
    'loadPaymentHistory loadPromotionRequests loadPupilPaymentStatus loadPupilResults loadPupils ' +
    'loadPupilsForPayment loadResultApprovals loadResultsTable loadSessionComparison ' +
    'loadSessionHistory loadSubjects loadTeacherAssignments loadTeachers logout ' +
    'migrateArrearsToNewSession nextLesson nextQuestion onResultCheckboxChange onResultSearch ' +
    'openBulkPrint openPrintReport openSubjectAssignmentModal prevQuestion previousLesson ' +
    'printReceipt quickApprovePromotion quickRejectPromotion recordPayment refreshRemarkSuggestions ' +
    'rejectAllPendingPromotions rejectPromotion removeCbtPassage removeCbtQuestion ' +
    'removeManualOverride resetFeeForm restartDemo restartLesson saveAllAttendance saveAllResults ' +
    'saveBulkTraitsAndSkills saveCbtTest saveClassSubjects saveFeeStructure saveRemarks ' +
    'scrollToSection selectCategory setSpeed showAnnounceForm showCbtCreateForm showClassForm ' +
    'showPupilForm showReview showSection showSubjectForm showTeacherForm showToast startTest ' +
    'submitPromotionRequest submitResultsForApproval submitTest switchResultApprovalsTab ' +
    'toggleAllPupilsPromotion toggleAllResultsSelection toggleAudienceFields toggleAutoPlay ' +
    'toggleDirectPublish toggleFlag toggleNavDrawer togglePlayPause togglePromotionPeriod ' +
    'toggleSessionComparison toggleSettings toggleSound toggleTeacherMode toggleTermProgress ' +
    'unassignTeacher updateAnnounceForm updateAnnounceReach viewAuditDetails viewPromotionDetails'
  ).split(' ');

  /* Functions kept on window only (written as window.name(...) before). */
  GLOBALS = GLOBALS.concat((
    'applyCalendarFilter bringOverLastSessionCalendar deleteCalendarEntry exportCalendarCSV ' +
    'loadSchoolCalendarSection loadTimetableSection openCalendarDay pickCalendarDay ' +
    'refreshHierarchyUI saveCalendarEntry saveHierarchyOrder selectCalendarType ' +
    'shiftCalendarMonth toggleCalendarRange'
  ).split(' '));

  function byId(id) { return document.getElementById(id); }

  /* Actions that are more than one call to a page function. */
  var CUSTOM = {
    preventSubmit: function (e) { e.preventDefault(); },
    submitAnnouncement: function (e) { e.preventDefault(); window.addAnnouncement(); },
    printPage: function () { window.print(); },
    hideElement: function (e, el, id) { byId(id).style.display = 'none'; },
    closeAlumniBackdrop: function (e, el) { if (e.target === el) window.closeAlumniRecord(); },
    demoShowFees: function () { byId('pp-fees').scrollIntoView({ behavior: 'smooth' }); },
    removeFixedOverlay: function (e, el) { el.closest('[style*=position]').remove(); },
    closeModal: function (e, el) { el.closest('.modal').querySelector('.modal-close').click(); },
    lnAdminApproveFromModal: function (e, el, id) { el.closest('.modal').remove(); window.lnAdminApproveNote(id); },
    lnAdminRejectFromModal: function (e, el, id) { el.closest('.modal').remove(); window.lnAdminRejectNote(id); },
    cbtPreviewFrom: function (e, el) { window.cbtShowPreview(el.closest('.cbt-passage-builder')); },
    cbtRemovePart: function (e, el, n) {
      el.closest('.cbt-part-row').remove();
      window.cbtRelabelParts(n);
      window.cbtScheduleAutosave();
    },
    /* The competition page keeps these objects as top-level constants. */
    'App.startCompetition': function () { App.startCompetition(); },
    'App.goIdle': function () { App.goIdle(); },
    'App.beginGroupStage': function () { App.beginGroupStage(); },
    'App.proceedFromBracket': function () { App.proceedFromBracket(); },
    'App.submitTBAnswer': function () { App.submitTBAnswer(); },
    'App.advanceAfterResult': function () { App.advanceAfterResult(); },
    'App.restart': function () { App.restart(); },
    'ReadyScreen.skip': function () { ReadyScreen.skip(); },
    'Match.undoLastAnswer': function () { Match.undoLastAnswer(); },
    'BreakCtrl.skip': function () { BreakCtrl.skip(); }
  };

  var has = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
  var allowed = Object.create(null);
  GLOBALS.forEach(function (name) { allowed[name] = true; });

  /** The arguments written on an element, ready to pass to a function. */
  function argsFor(el, event) {
    var raw = el.getAttribute('data-args');
    if (!raw) return [];
    return JSON.parse(raw).map(function (a) {
      return a === '$this' ? el : a === '$event' ? event : a;
    });
  }

  function run(name, el, event) {
    if (has(CUSTOM, name)) {
      CUSTOM[name].apply(el, [event, el].concat(argsFor(el, event)));
    } else if (allowed[name] && typeof window[name] === 'function') {
      window[name].apply(window, argsFor(el, event));
    } else {
      console.error('Unknown action:', name);
    }
  }

  ['click', 'change', 'input', 'submit'].forEach(function (type) {
    var attr = 'data-on-' + type;
    document.addEventListener(type, function (event) {
      // The path is fixed now, so a handler that redraws the page cannot change it.
      var path = event.composedPath();
      for (var i = 0; i < path.length && !event.cancelBubble; i++) {
        var el = path[i];
        if (!el.getAttribute) continue;
        var name = el.getAttribute(attr);
        if (!name) continue;
        // A script that set el.onclick (and so on) has taken this element over.
        if (el['on' + type]) continue;
        if (type === 'click' && el.disabled) continue;
        try { run(name, el, event); }
        catch (error) { console.error('Action "' + name + '" failed:', error); }
      }
    });
  });

  /** Arguments as an HTML-safe attribute value. */
  window.actArgs = function () {
    // A missing value becomes an empty string, not the word "null".
    var args = Array.prototype.map.call(arguments, function (a) { return a == null ? '' : a; });
    return JSON.stringify(args)
      .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
      .replace(/</g, '&lt;').replace(/>/g, '&gt;');
  };

  window.FahmidActions = { argsFor: argsFor };
})();
