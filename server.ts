import express from 'express';
import path from 'path';
import fs from 'fs';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import crypto from 'crypto';

// Initialize Express app
const app = express();
const PORT = 3000;

// Middleware
app.use(express.json({ limit: '15mb' })); // Support uploads of base64 photos up to 15MB

// Database Path for persisting greetings
const DATA_DIR = path.join(process.cwd(), 'data');
const DATA_FILE = path.join(DATA_DIR, 'greetings.json');

// Ensure data directory exists
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Memory cache + load from disk
interface GreetingRecord {
  id: string;
  sender: string;
  recipient?: string;
  eidType: 'fitr' | 'adha';
  message: string;
  templateId: string;
  photo?: string;
  photoFilter?: 'normal' | 'grayscale' | 'sepia' | 'vintage' | 'gold-glow';
  customTitle?: string;
  createdAt: number;
}

let greetingsDatabase: Record<string, GreetingRecord> = {};

if (fs.existsSync(DATA_FILE)) {
  try {
    const rawData = fs.readFileSync(DATA_FILE, 'utf-8');
    greetingsDatabase = JSON.parse(rawData);
    console.log(`Loaded ${Object.keys(greetingsDatabase).length} greetings from file database.`);
  } catch (error) {
    console.error('Failed to parse greetings JSON, starting fresh:', error);
    greetingsDatabase = {};
  }
}

function saveDatabase() {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(greetingsDatabase, null, 2), 'utf-8');
  } catch (error) {
    console.error('Failed to save greetings to disk:', error);
  }
}

// Lazy-initialize Gemini SDK handle to prevent crash on startup if GEMINI_API_KEY is missing
let aiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI | null {
  if (!aiClient) {
    const key = process.env.GEMINI_API_KEY;
    if (key && key !== 'MY_GEMINI_API_KEY') {
      try {
        aiClient = new GoogleGenAI({
          apiKey: key,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            }
          }
        });
        console.log('Gemini client successfully initialized.');
      } catch (err) {
        console.error('Failed to initialize Gemini Client:', err);
      }
    } else {
      console.warn('GEMINI_API_KEY is missing or draft in environment variables. Falling back to offline generation modes.');
    }
  }
  return aiClient;
}

// Fallback high-quality localized greetings
const STATIC_ARABIC_GREETINGS = {
  fitr: {
    classic: [
      "تقبل الله منا ومنكم صالح الأعمال، وكل عام وأنتم بخير بمناسبة عيد الفطر المبارك. أعاده الله علينا وعليكم باليمن والخير والبركات، وجعل أيامكم كلها أعياداً ومسرات.",
      "أهنئكم بقدوم عيد الفطر المبارك يسعدني أن أبعث إليكم بأجمل التهاني وأصدق التبريكات، سائلاً المولى عز وجل أن يأتيكم هذا العيد بالبركات المديدة والصحة والتوفيق وصالح الأعمال.",
      "أسعد الله أيامكم، وتقبل طاعاتكم، وجمعنا وإياكم على خير دائماً. كل عام وأنتم بخير وصحة وعافية، بمناسبة عيد الفطر السعيد."
    ],
    poetic: [
      "مضى الصيام وفاح عطر عبيرهِ ... وأطلَّ عيد الفطر بالبشاراتِ\nأزجى لكم من صميم الروح تهنئةً ... محفوفةً بالحب والصلواتِ ... عيدكم مبارك وسعيد وجميل!",
      "يا ليلة العيدِ طوفي حول منزلهم ... وبشّرِيهم بسعدٍ دائم الأثرِ\nكل عام وأنتم نبض قلوبنا وضياء عيوننا، أسعد الله عيد الفطر لقلوبكم الطاهرة.",
      "ألا يا واحة العيد المبارك نسّمِ ... على أحباب قلبي بالهنا والتبسّمِ\nكل عام وأنت بألف خير بمناسبة عيد الفطر السعيد."
    ],
    warm: [
      "إلى من يسكنون في قلوبنا، كل عام وأنتم بألف خير بمناسبة عيد الفطر. عساكم من عواده، ولا حرمنا الله من صدق أخوتكم وجميل حضوركم وتواجدكم الطيب غمرتكم البهجة.",
      "يا أغلى الناس، تقبل الله صيامكم وقيامكم وجعل عيد الفطر هذا بداية لأجمل الأوقات والضحكات في حياتكم. كل عام والبهجة تملأ عيونكم والدفء يعانق بيوتكم.",
      "بكل الحب والود، وعساكم من عوّاد هذا العيد المبارك، أتمنى لك ولعائلتك الكريمة أياماً مليئة بالسلام والأمان والمسرات والبهجة الدائمة."
    ],
    formal: [
      "بمناسبة حلول عيد الفطر السعيد، أتقدم إليكم بأصدق مشاعر التهنئة والتبريك، متمنياً لكم ولأسرتكم الكريمة دوام الصحة والسعادة والازدهار. تقبل الله طاعاتكم وكل عام وأنتم بخير وصحة.",
      "يطيب لي أن أرفع لمقامكم الكريم أخلص التهاني والتبريكات بمناسبة عيد الفطر المبارك، متمنياً لكم وافر العافية والنجاح والتقدم المستمر وسدد الله خطاكم.",
      "يسرني أن أتقدم إليكم بأجمل عبارات التهنئة بمناسبة عيد الفطر المبارك، داعياً المولى العلي القدير أن يتقبل منكم الأعمال الطيبة وأن يسود عليكم دوام المودة والاستقرار."
    ]
  },
  adha: {
    classic: [
      "أعاد الله عليكم عيد الأضحى المبارك بالخير واليمن والبركات، وتقبل الله منكم صالح الأعمال وصادق الطاعات. كل عام وأنتم وعائلتكم بألف خير وعافية.",
      "بمناسبة عيد الأضحى المبارك، يسرني أن أتقدم إليكم بتهنئة من القلب، راجياً من الله عز وجل أن يجعله عماً مباركاً محملاً بتحقيق الأمنيات والسلام لك ولأحبائك.",
      "لبيك اللهم لبيك، في هذه الأيام المباركة وعيد الأضحى الطيب، نسأل الله أن يتقبل دعاءكم وأضحيتكم وصالح أعمالكم، وكل عام وأنتم في نماء وصحة وبركة."
    ],
    poetic: [
      "أطلَّ العيدُ باسمًا سعيدًا ... تباشر فيه أفئدة العبادِ\nفيا رحمن تقبّل طاعةً وتبلّغنا ... عظيم الأجر في كل البلادِ ... كل عام وأنتم بخير بمناسبة عيد الأضحى!",
      "هفا قلبي لأحباب كرامِ ... يزينون الحياة مع السلامِ\nأهنئكم بيوم النحر حبًّا ... وأرجو الله وافر الأيامِ ... عيد أضحى مبارك لكم ولعائلتكم الكريمة.",
      "تطوف القلوب بفيض الوداد ... لتسعد بالعيد بعد الجهادِ\nفكل عام وصحبتكم واحة ... تظلل دربي بأبهى الرشادِ ... عيد أضحى مبارك."
    ],
    warm: [
      "بأرق عبارات الود والتقدير، أزف لقلوبكم الطيبة أجمل التهاني بعيد الأضحى المبارك. عساكم من عواده، وجعل الله بيوتكم عامرة دائماً بالأفراح والمسرات والضحكات.",
      "إلى الأحباب والأقارب القريبين من الفؤاد، كل عام وأنتم السند المشرق والبهجة المستمرة. تقبل الله طاعاتكم وأسعد عيد الأضحى بوجودكم العذب حولنا.",
      "من قلبي الممتن لوجودكم الفخم، أتمنى لكم عيد أضحى مبارك تزهو فيه الوجوه فرحاً والقلوب سكينة وطمأنينة ملؤها التوفيق والجمال."
    ],
    formal: [
      "بمناسبة عيد الأضحى المبارك، نتقدم إليكم بأسمى آيات التهاني والتبريكات، سائلين المولى عز وجل أن يعيده عليكم وعلى أسرتكم الكريمة بموفور الصحة والرفاه واليمن والأمان.",
      "يشرفني أن أتقدم بأصدق آيات التبريك والتهنئة بمناسبة حلول عيد الأضحى المبارك، راجياً من العلي القدير أن يرزقكم التنمية والتوفيق، ويسدد خطاكم في كل أعمالكم.",
      "بمناسبة يوم النحر الأعظم وعيد الأضحى السعيد، يسعدني الإعراب لكم عن خالص الود والاحترام، متمنياً لكم دوام النجاح والرقي، وصحة دائمة وعمرًا مديدًا."
    ]
  }
};

// --- API Endpoints ---

// 1. Generate Custom Greeting Message using Gemini
app.post('/api/generate-message', async (req, res): Promise<any> => {
  const { sender, recipient, eidType, mood } = req.body;
  
  if (!sender) {
    return res.status(400).json({ error: 'Sender name is required.' });
  }

  const selectedEid = eidType === 'adha' ? 'adha' : 'fitr';
  const selectedMood = ['classic', 'poetic', 'warm', 'formal'].includes(mood) ? mood : 'classic';

  const client = getGeminiClient();

  if (client) {
    try {
      const eidNameArabic = selectedEid === 'adha' ? 'عيد الأضحى المبارك' : 'عيد الفطر السعيد';
      const moodInstruct = {
        classic: 'أسلوب إسلامي تقليدي فخم فيه كلمات مباركة ووقار ورصانة ولغة فصحى راقية وممتدة في الأدعية والبركات.',
        poetic: 'أسلوب شاعري عذب مقفى (سجع لطيف أو بيتين من الشعر الجميل بوزن متناسق) يحمل المشاعر الصادقة والأشواق الطيبة.',
        warm: 'أسلوب عائلي دافئ ومبهج قريب من القلب مملوء بكلمات المحبة والألفة والدفء والقرابة والصحبة الطيبة.',
        formal: 'أسلوب رسمي مهني محترم وممتاز يخاطب الزملاء والمدراء وكبار الشخصيات بأفخم الكلمات من التقدير والاحترام وبلاغة القول.'
      }[selectedMood as 'classic' | 'poetic' | 'warm' | 'formal'];

      const recipientText = recipient ? `المُرسل إليه: "${recipient}"` : 'بدون تحديد اسم المرسل إليه بشكل خاص (تهنئة عامة بلهجة الخطاب للأحباب والأصدقاء والأهل)';
      
      const prompt = `
أريد كتابة رسالة تهنئة احترافية ومميزة ومبتكرة باللغة العربية بخصوص "${eidNameArabic}".
المرسل (الذي يهنئ): "${sender}"
${recipientText}
الأسلوب المطلوب للرسالة: ${moodInstruct}

تعليمات صارمة ومهمة جداً:
1. يجب أن تكون التهنئة باللغة العربية الفصحى البليغة والجميلة والراقية جداً.
2. اكتب التهنئة على شكل 2 إلى 3 أسطر قصيرة متناسقة تترك أثراً جميلاً ومؤثراً ومختلفاً عن رسائل الواتساب التقليدية والمستهلكة.
3. قم بدمج اسم المرسل "${sender}" بشكل طبيعي وذكي وجميل بذكاء في نهاية أو من ضمن التهنئة (على سبيل المثال: "محبكم ${sender}" أو "من أخيك ${sender}" أو "يصوغها ودّاً ${sender}" بصياغة تليق بالسياق).
4. إذا تم تحديد المرسل إليه "${recipient ?? ''}"، وجّه التهنئة له باسمه واجعل البدء فخماً وجميلاً.
5. لا تقم بتضمين أي عناوين فرعية أو تقديمات تذكيرية من قبيل "ها هي التهنئة:" أو "تفضل الرسالة". نريد نص الرسالة الفعلي الصافي مُباشرةً لتيم قراءته ونسخه.
`;

      const response = await client.models.generateContent({
        model: 'gemini-3.5-flash',
        contents: prompt,
        config: {
          systemInstruction: "أنت خبير محترف في البلاغة العربية وصياغة تهاني الأعياد والمناسبات الإسلامية بأفخم الحلل الأدبية بأسلوب رائق ومعبر."
        }
      });

      const message = response.text?.trim() || "";
      if (message) {
        return res.json({ message });
      }
    } catch (err: any) {
      console.error('Error with Gemini text generation, falling back:', err.message || err);
    }
  }

  // Fallback to static message store when Gemini doesn't exist/fails
  const fallbackList = STATIC_ARABIC_GREETINGS[selectedEid][selectedMood as 'classic' | 'poetic' | 'warm' | 'formal'];
  const randomIndex = Math.floor(Math.random() * fallbackList.length);
  let fallbackMessage = fallbackList[randomIndex];

  // Append sender elegantly
  if (recipient) {
    fallbackMessage = `أخي الفاضل ${recipient}،\n${fallbackMessage}\n\nيصوغها ودّاً: ${sender}`;
  } else {
    fallbackMessage = `${fallbackMessage}\n\nمحبكم ومهنّئكم: ${sender}`;
  }

  return res.json({ message: fallbackMessage });
});

// 2. Save Created Greeting
app.post('/api/greetings', async (req, res): Promise<any> => {
  const { sender, recipient, eidType, message, templateId, photo, photoFilter, customTitle } = req.body;

  if (!sender || !message || !templateId) {
    return res.status(400).json({ error: 'Sender, message, and templateId are required.' });
  }

  const id = crypto.randomBytes(4).toString('hex'); // Generate clean stable 8-char hex code

  const greetingRecord: GreetingRecord = {
    id,
    sender,
    recipient,
    eidType: eidType === 'adha' ? 'adha' : 'fitr',
    message,
    templateId,
    photo,
    photoFilter,
    customTitle,
    createdAt: Date.now()
  };

  greetingsDatabase[id] = greetingRecord;
  saveDatabase();

  return res.json({
    success: true,
    id,
    shareUrl: `${req.headers.origin || process.env.APP_URL || ''}/view/${id}`
  });
});

// 3. Retrieve Saved Greeting
app.get('/api/greetings/:id', async (req, res): Promise<any> => {
  const id = req.params.id;
  const greeting = greetingsDatabase[id];

  if (!greeting) {
    return res.status(404).json({ error: 'Greeting not found.' });
  }

  return res.json(greeting);
});

// Vite & Static file handler
async function startWebAndServer() {
  if (process.env.NODE_ENV !== 'production') {
    // Inject Vite middleware for development
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // Serve production static assets
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    
    // Redirect all UI pathways to Single Page App index.html
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server fully operative on port ${PORT} with environment: ${process.env.NODE_ENV || 'development'}`);
  });
}

startWebAndServer().catch(err => {
  console.error('Fatal dev server failure:', err);
});
