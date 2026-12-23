export type SupportedLangCode = 'te' | 'hi' | 'en' | 'ta' | 'kn';

export interface LanguagePack {
  code: SupportedLangCode;
  name: string;
  nativeName: string;
  speechCode: string; // BCP-47 for Web Speech fallback & TTS
  micInstruction: string;
  recordingPrompt: string;
  stopPrompt: string;
  confirmPrompt: string;
  duplicateNotice: string;
  unclearLocationPrompt: string;
  listenAgainLabel: string;
  reRecordLabel: string;
  submitVoiceLabel: string;
  statusLabels: Record<string, string>;
  priorityLabels: Record<string, string>;
}

export const SUPPORTED_LANGUAGES: LanguagePack[] = [
  {
    code: 'en',
    name: 'English',
    nativeName: 'English',
    speechCode: 'en-IN',
    micInstruction: 'Tap the microphone button and describe the civic issue, street, and nearby landmark.',
    recordingPrompt: 'Recording now. Speak clearly about the problem and location.',
    stopPrompt: 'Recording stopped. Processing your complaint...',
    confirmPrompt: 'Please listen and confirm these details before submitting.',
    duplicateNotice:
      'This issue has already been reported. Your report has been added to the existing incident. You can track its progress here.',
    unclearLocationPrompt: 'We could not clearly detect the exact area or street. Please select it on the map before submitting.',
    listenAgainLabel: 'Listen Again',
    reRecordLabel: 'Re-record',
    submitVoiceLabel: 'Confirm & Submit Complaint',
    statusLabels: {
      Submitted: 'Submitted',
      'Under Review': 'Under Review',
      Assigned: 'Assigned',
      'In Progress': 'In Progress',
      Resolved: 'Resolved',
      Closed: 'Closed',
      Rejected: 'Rejected',
      Reopened: 'Reopened',
    },
    priorityLabels: {
      Low: 'Low',
      Medium: 'Medium',
      High: 'High',
      Critical: 'Critical',
    },
  },
  {
    code: 'te',
    name: 'Telugu',
    nativeName: 'తెలుగు',
    speechCode: 'te-IN',
    micInstruction: 'మైక్రోఫోన్ బటన్ నొక్కి, సమస్య, వీధి మరియు దగ్గరలోని ల్యాండ్‌మార్క్ చెప్పండి.',
    recordingPrompt: 'రికార్డింగ్ జరుగుతోంది. సమస్య మరియు ప్రాంతాన్ని స్పష్టంగా చెప్పండి.',
    stopPrompt: 'రికార్డింగ్ ఆగింది. మీ ఫిర్యాదును ప్రాసెస్ చేస్తున్నాము...',
    confirmPrompt: 'సమర్పించే ముందు దయచేసి ఈ వివరాలను విని నిర్ధారించండి.',
    duplicateNotice:
      'ఈ సమస్య ఇప్పటికే నమోదు చేయబడింది. మీ ఫిర్యాదును ఇప్పటికే ఉన్న సంఘటనకు జోడించాము. దాని పురోగతిని ఇక్కడ ట్రాక్ చేయవచ్చు.',
    unclearLocationPrompt: 'సరైన ప్రాంతం లేదా వీధి స్పష్టంగా గుర్తించబడలేదు. దయచేసి మ్యాప్‌లో ఎంచుకోండి.',
    listenAgainLabel: 'మళ్లీ వినండి',
    reRecordLabel: 'మళ్లీ రికార్డ్ చేయండి',
    submitVoiceLabel: 'నిర్ధారించి సమర్పించండి',
    statusLabels: {
      Submitted: 'సమర్పించబడింది (Submitted)',
      'Under Review': 'సమీక్షలో ఉంది (Under Review)',
      Assigned: 'శాఖకు కేటాయించబడింది (Assigned)',
      'In Progress': 'పని జరుగుతోంది (In Progress)',
      Resolved: 'పరిష్కరించబడింది (Resolved)',
      Closed: 'మూసివేయబడింది (Closed)',
      Rejected: 'తిరస్కరించబడింది (Rejected)',
      Reopened: 'మళ్లీ తెరవబడింది (Reopened)',
    },
    priorityLabels: {
      Low: 'తక్కువ (Low)',
      Medium: 'మధ్యస్థం (Medium)',
      High: 'అధికం (High)',
      Critical: 'అత్యవసరం (Critical)',
    },
  },
  {
    code: 'hi',
    name: 'Hindi',
    nativeName: 'हिन्दी',
    speechCode: 'hi-IN',
    micInstruction: 'माइक्रोफोन बटन दबाएँ और समस्या, सड़क तथा नज़दीकी पहचान बताएँ।',
    recordingPrompt: 'रिकॉर्डिंग चालू है। कृपया समस्या और स्थान स्पष्ट रूप से बोलें।',
    stopPrompt: 'रिकॉर्डिंग रुक गई। आपकी शिकायत समझी जा रही है...',
    confirmPrompt: 'सबमिट करने से पहले कृपया सुनें और विवरण की पुष्टि करें।',
    duplicateNotice:
      'यह समस्या पहले ही दर्ज की जा चुकी है। आपकी रिपोर्ट उसी घटना में जोड़ दी गई है। आप यहाँ इसकी प्रगति देख सकते हैं।',
    unclearLocationPrompt: 'सटीक क्षेत्र या सड़क स्पष्ट नहीं मिली। कृपया सबमिट करने से पहले मैप पर चुनें।',
    listenAgainLabel: 'फिर से सुनें',
    reRecordLabel: 'दोबारा रिकॉर्ड करें',
    submitVoiceLabel: 'पुष्टि करें और सबमिट करें',
    statusLabels: {
      Submitted: 'दर्ज किया गया (Submitted)',
      'Under Review': 'समीक्षा में (Under Review)',
      Assigned: 'विभाग को सौंपा गया (Assigned)',
      'In Progress': 'कार्य प्रगति पर (In Progress)',
      Resolved: 'समाधान हो गया (Resolved)',
      Closed: 'बंद (Closed)',
      Rejected: 'अस्वीकृत (Rejected)',
      Reopened: 'पुनः खोला गया (Reopened)',
    },
    priorityLabels: {
      Low: 'कम (Low)',
      Medium: 'मध्यम (Medium)',
      High: 'उच्च (High)',
      Critical: 'गंभीर (Critical)',
    },
  },
  {
    code: 'ta',
    name: 'Tamil',
    nativeName: 'தமிழ்',
    speechCode: 'ta-IN',
    micInstruction: 'மைக்ரோஃபோன் பொத்தானை அழுத்தி, பிரச்சினை, தெரு மற்றும் அருகிலுள்ள அடையாளத்தைச் சொல்லுங்கள்.',
    recordingPrompt: 'பதிவு நடைபெறுகிறது. பிரச்சினையையும் இடத்தையும் தெளிவாகச் சொல்லுங்கள்.',
    stopPrompt: 'பதிவு நின்றது. உங்கள் புகார் செயல்படுத்தப்படுகிறது...',
    confirmPrompt: 'சமர்ப்பிப்பதற்கு முன் கேட்டு விவரங்களை உறுதி செய்யவும்.',
    duplicateNotice:
      'இந்தப் பிரச்சினை ஏற்கனவே புகாரளிக்கப்பட்டுள்ளது. உங்கள் புகார் அதே சம்பவத்துடன் இணைக்கப்பட்டுள்ளது. அதன் முன்னேற்றத்தை இங்கே பார்க்கலாம்.',
    unclearLocationPrompt: 'சரியான இடம் அல்லது தெரு தெளிவாகக் கிடைக்கவில்லை. வரைபடத்தில் தேர்ந்தெடுக்கவும்.',
    listenAgainLabel: 'மீண்டும் கேளுங்கள்',
    reRecordLabel: 'மீண்டும் பதிவு செய்',
    submitVoiceLabel: 'உறுதிப்படுத்தி சமர்ப்பிக்கவும்',
    statusLabels: {
      Submitted: 'சமர்ப்பிக்கப்பட்டது (Submitted)',
      'Under Review': 'பரிசீலனையில் (Under Review)',
      Assigned: 'துறைக்கு ஒதுக்கப்பட்டது (Assigned)',
      'In Progress': 'நடைபெறுகிறது (In Progress)',
      Resolved: 'தீர்க்கப்பட்டது (Resolved)',
      Closed: 'மூடப்பட்டது (Closed)',
      Rejected: 'நிராகரிக்கப்பட்டது (Rejected)',
      Reopened: 'மீண்டும் திறக்கப்பட்டது (Reopened)',
    },
    priorityLabels: {
      Low: 'குறைவு (Low)',
      Medium: 'நடுத்தரம் (Medium)',
      High: 'அதிகம் (High)',
      Critical: 'அவசரம் (Critical)',
    },
  },
  {
    code: 'kn',
    name: 'Kannada',
    nativeName: 'ಕನ್ನಡ',
    speechCode: 'kn-IN',
    micInstruction: 'ಮೈಕ್ರೋಫೋನ್ ಬಟನ್ ಒತ್ತಿ, ಸಮಸ್ಯೆ, ರಸ್ತೆ ಮತ್ತು ಹತ್ತಿರದ ಗುರುತನ್ನು ಹೇಳಿ.',
    recordingPrompt: 'ರೆಕಾರ್ಡಿಂಗ್ ನಡೆಯುತ್ತಿದೆ. ಸಮಸ್ಯೆ ಮತ್ತು ಸ್ಥಳವನ್ನು ಸ್ಪಷ್ಟವಾಗಿ ಹೇಳಿ.',
    stopPrompt: 'ರೆಕಾರ್ಡಿಂಗ್ ನಿಂತಿದೆ. ನಿಮ್ಮ ದೂರನ್ನು ಪ್ರಕ್ರಿಯೆಗೊಳಿಸಲಾಗುತ್ತಿದೆ...',
    confirmPrompt: 'ಸಲ್ಲಿಸುವ ಮೊದಲು ದಯವಿಟ್ಟು ಕೇಳಿ ಮತ್ತು ವಿವರಗಳನ್ನು ದೃಢೀಕರಿಸಿ.',
    duplicateNotice:
      'ಈ ಸಮಸ್ಯೆಯನ್ನು ಈಗಾಗಲೇ ವರದಿ ಮಾಡಲಾಗಿದೆ. ನಿಮ್ಮ ದೂರನ್ನು ಅದೇ ಘಟನೆಗೆ ಸೇರಿಸಲಾಗಿದೆ. ಅದರ ಪ್ರಗತಿಯನ್ನು ಇಲ್ಲಿ ನೋಡಬಹುದು.',
    unclearLocationPrompt: 'ಸರಿಯಾದ ಪ್ರದೇಶ ಅಥವಾ ರಸ್ತೆ ಸ್ಪಷ್ಟವಾಗಿಲ್ಲ. ದಯವಿಟ್ಟು ನಕ್ಷೆಯಲ್ಲಿ ಆಯ್ಕೆ ಮಾಡಿ.',
    listenAgainLabel: 'ಮತ್ತೆ ಕೇಳಿ',
    reRecordLabel: 'ಮತ್ತೆ ರೆಕಾರ್ಡ್ ಮಾಡಿ',
    submitVoiceLabel: 'ದೃಢೀಕರಿಸಿ ಸಲ್ಲಿಸಿ',
    statusLabels: {
      Submitted: 'ಸಲ್ಲಿಸಲಾಗಿದೆ (Submitted)',
      'Under Review': 'ಪರಿಶೀಲನೆಯಲ್ಲಿದೆ (Under Review)',
      Assigned: 'ಇಲಾಖೆಗೆ ನಿಯೋಜಿಸಲಾಗಿದೆ (Assigned)',
      'In Progress': 'ಪ್ರಗತಿಯಲ್ಲಿದೆ (In Progress)',
      Resolved: 'ಪರಿಹರಿಸಲಾಗಿದೆ (Resolved)',
      Closed: 'ಮುಚ್ಚಲಾಗಿದೆ (Closed)',
      Rejected: 'ತಿರಸ್ಕರಿಸಲಾಗಿದೆ (Rejected)',
      Reopened: 'ಮರುತೆರೆಯಲಾಗಿದೆ (Reopened)',
    },
    priorityLabels: {
      Low: 'ಕಡಿಮೆ (Low)',
      Medium: 'ಮಧ್ಯಮ (Medium)',
      High: 'ಹೆಚ್ಚು (High)',
      Critical: 'ತುರ್ತು (Critical)',
    },
  },
];

export function getLanguagePack(codeOrName: string | null | undefined): LanguagePack {
  const s = (codeOrName || 'en').toLowerCase();
  if (s === 'te' || s.includes('telugu')) return SUPPORTED_LANGUAGES.find((l) => l.code === 'te')!;
  if (s === 'hi' || s.includes('hindi')) return SUPPORTED_LANGUAGES.find((l) => l.code === 'hi')!;
  if (s === 'ta' || s.includes('tamil')) return SUPPORTED_LANGUAGES.find((l) => l.code === 'ta')!;
  if (s === 'kn' || s.includes('kannada')) return SUPPORTED_LANGUAGES.find((l) => l.code === 'kn')!;
  return SUPPORTED_LANGUAGES.find((l) => l.code === 'en')!;
}

export function getLocalizedStatus(status: string | undefined, lang: string | undefined): string {
  const pack = getLanguagePack(lang);
  return pack.statusLabels[status || 'Submitted'] || status || 'Submitted';
}

export function getLocalizedPriority(priority: string | undefined, lang: string | undefined): string {
  const pack = getLanguagePack(lang);
  return pack.priorityLabels[priority || 'Medium'] || priority || 'Medium';
}
