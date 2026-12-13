/**
 * Short subject names, shared by the report card and the pupil portal.
 * To change an abbreviation, edit the list below.
 */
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
