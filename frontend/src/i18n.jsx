import { createContext, useContext } from 'react';
// English / Hindi / Marathi labels for the citizen portal. Missing keys fall back to English.
// NOTE: the Hindi and Marathi texts were prepared without a native-speaker review - please have them checked before public launch.
export const LANGS = { en: 'English', hi: 'हिन्दी', mr: 'मराठी' };
const T = {
  en: { report: 'Report a problem', myComplaints: 'My complaints', search: 'Search reference, type or address', allStatuses: 'All statuses', notifications: 'Notifications', markAllRead: 'Mark all as read',
    noNotifications: 'No notifications yet', timeline: 'Complaint timeline', status: 'Status', lastUpdated: 'Last updated', reference: 'Reference number', submit: 'Submit complaint', signOut: 'Sign out',
    provideInfo: 'Provide information', reopen: 'Reopen complaint', rateService: 'Rate the service', emailSent: 'E-mail sent', emailPending: 'E-mail queued', emailFailed: 'E-mail could not be sent', portalOnly: 'Portal notification only',
    emailNotConfigured: 'E-mail not set up yet', emailOff: 'E-mail switched off', settings: 'Settings', language: 'Language', optionalEmails: 'E-mail me about optional progress updates', live: 'Live', offlineMode: 'Reconnecting (checking every 10 s)',
    nextSteps: 'What happens next', reason: 'Reason', assignedTo: 'Assigned to', department: 'Department', resolution: 'Resolution', previous: 'Previous', next: 'Next', noComplaints: 'You have not reported anything yet.', close: 'Close', send: 'Send' },
  hi: { report: 'समस्या दर्ज करें', myComplaints: 'मेरी शिकायतें', search: 'संदर्भ क्रमांक, प्रकार या पता खोजें', allStatuses: 'सभी स्थितियाँ', notifications: 'सूचनाएँ', markAllRead: 'सभी को पढ़ा हुआ चिह्नित करें',
    noNotifications: 'अभी कोई सूचना नहीं', timeline: 'शिकायत की समय-रेखा', status: 'स्थिति', lastUpdated: 'अंतिम अपडेट', reference: 'संदर्भ क्रमांक', submit: 'शिकायत जमा करें', signOut: 'साइन आउट',
    provideInfo: 'जानकारी दें', reopen: 'शिकायत फिर से खोलें', rateService: 'सेवा को रेटिंग दें', emailSent: 'ई-मेल भेजा गया', emailPending: 'ई-मेल कतार में है', emailFailed: 'ई-मेल नहीं भेजा जा सका', portalOnly: 'केवल पोर्टल सूचना',
    emailNotConfigured: 'ई-मेल अभी सेट नहीं है', emailOff: 'ई-मेल बंद है', settings: 'सेटिंग्स', language: 'भाषा', optionalEmails: 'वैकल्पिक प्रगति अपडेट के लिए मुझे ई-मेल भेजें', live: 'लाइव', offlineMode: 'पुनः कनेक्ट हो रहा है (हर 10 सेकंड में जाँच)',
    nextSteps: 'आगे क्या होगा', reason: 'कारण', assignedTo: 'सौंपा गया', department: 'विभाग', resolution: 'समाधान', previous: 'पिछला', next: 'अगला', noComplaints: 'आपने अभी तक कोई शिकायत दर्ज नहीं की है।', close: 'बंद करें', send: 'भेजें' },
  mr: { report: 'समस्या नोंदवा', myComplaints: 'माझ्या तक्रारी', search: 'संदर्भ क्रमांक, प्रकार किंवा पत्ता शोधा', allStatuses: 'सर्व स्थिती', notifications: 'सूचना', markAllRead: 'सर्व वाचले म्हणून खूण करा',
    noNotifications: 'अजून कोणतीही सूचना नाही', timeline: 'तक्रारीची कालरेषा', status: 'स्थिती', lastUpdated: 'शेवटचे अद्यतन', reference: 'संदर्भ क्रमांक', submit: 'तक्रार सादर करा', signOut: 'साइन आउट',
    provideInfo: 'माहिती द्या', reopen: 'तक्रार पुन्हा उघडा', rateService: 'सेवेला रेटिंग द्या', emailSent: 'ई-मेल पाठवला', emailPending: 'ई-मेल रांगेत आहे', emailFailed: 'ई-मेल पाठवता आला नाही', portalOnly: 'फक्त पोर्टल सूचना',
    emailNotConfigured: 'ई-मेल अजून सेट नाही', emailOff: 'ई-मेल बंद आहे', settings: 'सेटिंग्ज', language: 'भाषा', optionalEmails: 'पर्यायी प्रगती अद्यतनांसाठी मला ई-मेल पाठवा', live: 'लाइव्ह', offlineMode: 'पुन्हा कनेक्ट होत आहे (दर १० सेकंदांनी तपासणी)',
    nextSteps: 'पुढे काय होईल', reason: 'कारण', assignedTo: 'नियुक्त', department: 'विभाग', resolution: 'निराकरण', previous: 'मागील', next: 'पुढील', noComplaints: 'तुम्ही अजून कोणतीही तक्रार नोंदवलेली नाही.', close: 'बंद करा', send: 'पाठवा' },
};
export const LangContext = createContext({ lang: 'en', t: k => T.en[k] || k, setLang: () => {} });
export const makeT = lang => k => (T[lang] && T[lang][k]) || T.en[k] || k;
export const useT = () => useContext(LangContext);
