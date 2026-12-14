# AL QURAN KAREEM — AlquranEpoint

স্মার্ট কুরআন শেখার অ্যাপ — পড়ুন, শুনুন, নিজের তিলাওয়াত অনুসরণ করুন।
Build-free (HTML + CSS + Vanilla JS) প্রোটোটাইপ; কোনো বিল্ড ধাপ বা API key লাগে না।

## ফোল্ডার কাঠামো

```
AlquranEpoint/
├── index.html                  ← অ্যাপের একমাত্র পেজ (সব ভিউ)
├── css/style.css               ← থিম, লেআউট, কম্পাস, হাইলাইট
├── js/tracker.js               ← Speech Recognition + Needleman–Wunsch word alignment
├── js/recitation-analysis.js   ← মাইক্রোফোন সিগন্যাল (RMS) পরীক্ষা — শুধু ভিত্তি
├── js/app.js                   ← রাউটার, রিডার, নামাজ, কিবলা, UI wiring
├── serve.py                    ← লোকাল প্রিভিউ সার্ভার (no-cache)
├── docs/ARCHITECTURE.md        ← আর্কিটেকচার, feasibility, রোডম্যাপ
└── docs/RECITATION_ANALYSIS.md ← তাজবিদ ইঞ্জিনের সৎ অবস্থা ও মডেল তথ্য
```

## চালানোর নিয়ম

`file://` দিয়ে খুললে কম্পাস/মাইক/API কাজ করবে না। একটি লোকাল সার্ভার দরকার:

```bash
python3 serve.py 8000        # no-cache dev server (preferred)
# বা: python3 -m http.server 8000
# তারপর: http://localhost:8000
```

`serve.py` বান্ডলারের বদলে শুধু `Cache-Control: no-store` যোগ করে, যাতে CSS/JS এডিট করার পর
ব্রাউজার পুরোনো ফাইল না দেখায়।

মাইক, জিওলোকেশন ও সেন্সরের জন্য **HTTPS** (বা `localhost`) আবশ্যক।

## ফিচার

| ফিচার | অবস্থা | নির্ভরতা |
|---|---|---|
| ১১৪ সূরা / ৬০৪ পৃষ্ঠা রিডার (আরবি + বাংলা + ইংরেজি) | ✅ | `api.alquran.cloud` |
| আয়াতভিত্তিক অডিও (Mishary Alafasy) | ✅ | `ar.alafasy` MP3 |
| বুকমার্ক, শেষ পড়া (তারিখসহ), ফন্ট সাইজ, ডার্ক/লাইট | ✅ | `localStorage` |
| নামাজের সময় + কাউন্টডাউন + হিজরি তারিখ | ✅ | `api.aladhan.com` (method + school) |
| কিবলা কম্পাস (সেন্সর/ম্যানুয়াল) | ✅ | Geolocation + DeviceOrientation |
| তিলাওয়াত ট্র্যাকার (শব্দ-ক্রম অনুসরণ) | ⚠️ পরীক্ষামূলক | Web Speech API (`ar-SA`) |
| তাজবিদ/মাখরাজ যাচাই | ❌ হয়নি | প্রশিক্ষিত মডেল দরকার — `docs/RECITATION_ANALYSIS.md` |
| অফলাইন ক্যাশ / PWA | ❌ হয়নি | রোডম্যাপ ধাপ ৫ |

## ট্র্যাকার আসলে কী করে (সৎ সীমা)

- ব্রাউজারের Speech Recognition আরবি টেক্সট দেয় → **normalize** → আয়াতের শব্দের সঙ্গে Needleman–Wunsch alignment।
- তুলনা হয় "spoken form"-এ: তাশকিল/সুকুন/শাদ্দা/তানউইন বাদ, দীর্ঘ স্বর অক্ষর হিসেবে থাকে (`قَالَ → قال`)।
- তাই এটি **শব্দ ও ক্রম অনুসরণ** করে — কোথায় আছেন তা দেখায়।
- **উচ্চারণ, হরকত, মদ্দ, গুন্নাহ, মাখরাজ বা তাজবিদের শুদ্ধতা যাচাই করে না।** UI-তে তাই "নির্ভুলতা" কখনো সংখ্যা হিসেবে দেখানো হয় না; শুধু "শোনা শব্দ" ও "ক্রমে মিলেছে" গণনা দেখায়।
- Speech Recognition ব্রাউজার/সেবাদাতার সার্ভারে অডিও পাঠাতে পারে; অ্যাপ নিজে রেকর্ড বা সংরক্ষণ করে না।

## ছোট নোট

- API ছাড়া (অফলাইন) রিডার/নামাজ লোড হবে না — ইন্টারনেট লাগবে।
- AI বা অটো-স্কোর কোনো যোগ্য শিক্ষকের বিকল্প নয়।

## Development notes

- কোনো bundler নেই; ফাইল এডিট করলেই কার্যকর।
- নতুন ফিচার যোগ করার আগে `docs/ARCHITECTURE.md` পড়ুন।
- Legacy `QuranText.tokenizeArabic()` = display/index form; মেলানোর জন্য `QuranText.tokenizeSpoken()` ব্যবহার করুন।
