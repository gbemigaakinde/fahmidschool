document.addEventListener('DOMContentLoaded', function () {
  var root = document.getElementById('admissions-wizard');
  if (!root || !window.FahmidWizard) return;

  window.FahmidWizard.build(root, {
    eyebrow: 'Admission Enquiry',
    whatsappNumber: '2348061427297',
    smsNumber: '+2348061427297',
    email: 'fahmidschool@gmail.com',

    questions: [
      {
        id: 'parent_first_name', label: "What's your first name?", reviewLabel: "Parent's First Name",
        type: 'text', required: true, autocomplete: 'given-name', placeholder: 'e.g. Amina'
      },
      {
        id: 'parent_last_name', label: 'And your last name?', reviewLabel: "Parent's Last Name",
        type: 'text', required: true, autocomplete: 'family-name', placeholder: 'e.g. Bello'
      },
      {
        id: 'parent_phone', label: "What's your phone number?", reviewLabel: "Parent's Phone",
        type: 'tel', required: true, autocomplete: 'tel', placeholder: 'e.g. 080 000 0000'
      },
      {
        id: 'parent_email', label: "What's your email address?", reviewLabel: "Parent's Email",
        type: 'email', required: false, autocomplete: 'email', placeholder: 'e.g. amina@email.com',
        helper: 'Optional, but useful for sending you documents.'
      },
      {
        id: 'child_first_name', label: "What's your child's first name?", reviewLabel: "Child's First Name",
        type: 'text', required: true, placeholder: 'e.g. Ibrahim'
      },
      {
        id: 'child_last_name', label: "And your child's last name?", reviewLabel: "Child's Last Name",
        type: 'text', required: true, placeholder: 'e.g. Bello'
      },
      {
        id: 'child_dob', label: "What's your child's date of birth?", reviewLabel: "Child's Date of Birth",
        type: 'date', required: true
      },
      {
        id: 'year_group', label: 'Which year group are you applying for?', reviewLabel: 'Year Group',
        type: 'select', required: true, columns: 3,
        options: [
          { value: 'nursery1', label: 'Nursery 1 (Ages 2–3)' },
          { value: 'nursery2', label: 'Nursery 2 (Ages 3–4)' },
          { value: 'kg', label: 'Kindergarten / Reception (Ages 4–5)' },
          { value: 'primary1', label: 'Primary 1' },
          { value: 'primary2', label: 'Primary 2' },
          { value: 'primary3', label: 'Primary 3' },
          { value: 'primary4', label: 'Primary 4' },
          { value: 'primary5', label: 'Primary 5' },
          { value: 'primary6', label: 'Primary 6' }
        ]
      },
      {
        id: 'entry_term', label: 'Which term would you like your child to start?', reviewLabel: 'Preferred Entry Term',
        type: 'select', required: true,
        options: [
          { value: 'first-term-2026', label: 'First Term — September 2026' },
          { value: 'second-term-2026', label: 'Second Term — January 2027' },
          { value: 'third-term-2027', label: 'Third Term — April 2027' }
        ]
      },
      {
        id: 'message', label: 'Anything else we should know?', reviewLabel: 'Additional Notes',
        type: 'textarea', required: false, placeholder: "Special requirements, questions, or anything else you'd like to mention…"
      }
    ],

    formatMessage: function (a, qs) {
      var yearOpt = qs[7].options.find(function (o) { return o.value === a.year_group; });
      var termOpt = qs[8].options.find(function (o) { return o.value === a.entry_term; });
      var dob = a.child_dob ? new Date(a.child_dob + 'T00:00:00') : null;
      var dobText = dob && !isNaN(dob.getTime())
        ? dob.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
        : (a.child_dob || '—');

      return [
        'Admission Enquiry — Fahmid School',
        '',
        'Parent/Guardian: ' + (a.parent_first_name || '') + ' ' + (a.parent_last_name || ''),
        'Phone: ' + (a.parent_phone || '—'),
        'Email: ' + (a.parent_email || 'Not provided'),
        '',
        "Child's Name: " + (a.child_first_name || '') + ' ' + (a.child_last_name || ''),
        'Date of Birth: ' + dobText,
        'Year Group: ' + (yearOpt ? yearOpt.label : 'Not specified'),
        'Preferred Entry Term: ' + (termOpt ? termOpt.label : 'Not specified'),
        '',
        'Additional Notes:',
        (a.message || 'None')
      ].join('\n');
    },

    emailSubject: function (a) {
      return 'Admission Enquiry: ' + (a.child_first_name || '') + ' ' + (a.child_last_name || '');
    }
  });
});
