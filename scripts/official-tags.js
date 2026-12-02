import { TAG_NAMES, withoutCoveredGroups } from '../site/tags.js';

// The official sources' own categories → the site's tags (site/tags.js), for the importer
// (scripts/import-official.js, maintainer 2026-12-01). 教典's 分類 map is the one iTaigi's words were
// tagged with (the since-deleted scripts/classify-itaigi.js, 86735cf7; this copy adds 林業鐵路
// stations); 台語新詞辭庫's tags are mapped here by hand.
// Categories left out say nothing about meaning (泛稱, 相關用語, 副詞, 百家姓 stroke counts, 生活, …), or
// group words by topic, not meaning (台語新詞's countries hold 拜登 and 漢堡, 流行語 社畜, 生物 木棉花).

const KAUTIAN_CATEGORY_TAGS = {
  生理構造: '身軀', 體態樣貌: '身軀', 傷疾病痛: '病疼', 醫療保健: '病疼',
  '食物、飲料、煙酒': '食食', 飲食行為: '食食', 飲食物具: '家私',
  '建築物、結構': '厝宅', 居住環境: '厝宅', '房屋租賃、搬遷': '厝宅',
  生活用品: '家私', 生產工具: '家私', 衣帽鞋襪: '家私', 珠寶飾品: '家私', '理容、化妝': '家私', 縫紉洗熨: '家私',
  '交通、運輸': '交通', '道路、橋梁': '交通', 旅運設施: '交通',
  天文: '自然', 地理: '自然', 自然現象: '自然', 氣候溫度: '自然', 資源礦物: '自然', 災禍: '自然',
  時間節令: '時間', 節氣: '時間',
  舊地名: '地號名', 山脈: '地號名', 河川: '地號名', 海港: '地號名', 廟宇: '地號名',
  魚蝦海獸: '動物', 禽類: '動物', 獸類: '動物', 昆蟲類: '動物', '爬蟲、兩棲類': '動物', 其他動物: '動物', '動物形體、行為': '動物',
  花草樹木: '植物', '植物形體、狀態': '植物', 蔬果作物: '植物',
  '宗族、家庭': '親情', 稱謂輩分: '親情', '性別、婚姻': '親情',
  '地位、身世、背景': '人物', '人種、民族': '人物',
  服務業及其他: '頭路', 軍公教業: '頭路', 農林業: '頭路', 漁牧業: '頭路',
  商業: '生理', '財務單位、活動': '生理', 錢財資產: '生理',
  政治: '社會', 法律: '社會', 外交: '社會', 軍事: '社會', '國家、社會、民眾': '社會', 組織團體: '社會',
  '教育、學術': '讀冊', '語言、文字、符號': '讀冊', 文教處所: '讀冊',
  '科技、工業': '科技', '郵電、網路': '科技',
  '體育、運動': '運動',
  '休閒、娛樂': '𨑨迌', '戲劇、音樂': '𨑨迌', '文學、藝術': '𨑨迌', 旅行: '𨑨迌',
  '神明、鬼怪、教派': '宗教', '神職、神巫、信徒': '宗教', 婚喪喜慶: '宗教',
  心理活動: '心情', 心理狀態: '心情', '反應、表情': '心情',
  個性風格: '性地', 氣質態度: '性地', 才智能力: '性地', 道德評價: '性地', 待人處事: '性地',
  '一般動詞-行為動詞': '動作', '一般動詞-靜態動詞': '動作', '一般動詞-活動動詞': '動作', 肢體動作: '動作', 感官動作: '動作', 生活勞動: '動作',
  '性質、程度': '形容', '顏色、氣味': '形容', '擬聲、擬態': '形容', '形貌、體積': '形容', '數詞、量詞': '形容',
  '境況、狀態-擬人': '形容', '境況、狀態-擬物': '形容', '境況、狀態-擬事': '形容',
  外來詞: '外來語',
};
// station-name categories (捷運 / 臺鐵 lines) and county names are place names too
const isPlaceCategory = (category) => /捷運|輕軌|幹線|支線|南迴線|林業鐵路|[縣市]$/.test(category);
// the 附錄 俗諺 are indexed by the first character's strokes (首字一畫 … 首字其他筆畫, maintainer
// 2026-12-02); the 百家姓 use bare stroke counts (二畫 …) and get no tag
const isSayingCategory = (category) => category.startsWith('首字');

const TAIGITV_GROUPS = {
  運動: [
    '體育', '球類運動', '棒球', '野球', '亞運比賽項目', '野球數據', '投手', '球種', '進攻', '健身', '守備', '武藝運動', '武術',
    '水上運動', '野手', '2024巴黎奧運台灣隊參賽項目', '田徑', '滑輪運動', '教練', '賽制', '體操', '投手分工', '體育項目', '籃球',
    '足球', '投手風格', '球員身份', '裁判', '跤球', '出手方式', '游泳', '射箭', '馬術', '智力運動', '冬奧比賽項目', '打擊數據', '射擊',
    '球團人員', '自由車', '電競', '擊劍', '場務', '角力', '相偃', '空手道', '滑板', '有氧運動', '運動分類', '划船', '競技舞蹈', '街舞',
    '跆拳道', '極限運動', '運動舞蹈', '運動器材', '體育器材',
  ],
  食食: [
    '食食', '飲食', '食物', '甜品', '料理', '小吃', '飲料', '早餐店', '零食', '咖啡', '調味料', '乳製品', '沾醬', '茶', '搵料', '黃豆製品',
    '麵包', '麭', '水果', '炸物', '糋路', '馬鈴薯', '料理方式', '食品營養素', '速食', '肉',
  ],
  家私: [
    '美妝保養', '化妝品', '化妝用具', '生活用品', '護膚保養品', '化妝刷具', '化妝筅', '料理工具', '寵物用品', '動物伴用品', '底妝', '定妝',
    '美甲', '穿著', '穿插', '妝法', '妝容',
  ],
  形容: ['化妝形容'],
  科技: ['科技', '軟體', '資訊', '網路', '科技產品', '電腦', '科學', '社群媒體', '工程', '硬體', '化學', '半導體', '工業', '物理'],
  病疼: ['健康', '傷病', '醫藥', '醫療', '新冠肺炎', '醫美', '癌症', '禽流感'],
  動物: ['動物', '寵物', '動物伴'],
  植物: ['植物'],
  人物: ['身分', '學生', '人名', '民族'],
  親情: ['育兒', '飼囝', '婚姻'],
  社會: [
    '政治', '軍事', '民生', '法律', '社會新聞', '資訊戰', '俄烏戰爭', '露烏戰爭', '弊案', '消防', '兩岸', '毒品', '治安', '警察', '組織',
    '公共設施', '媒體',
  ],
  生理: ['經濟', '商業', '消費', '品牌名', '物流'],
  頭路: ['農業', '畜牧', '工藝', '傳統產業'],
  𨑨迌: ['娛樂', '藝文', '休閒活動', '音樂', '影視'],
  自然: ['環境', '氣象', '災害', '氣候變遷', '生態', '地動', '地震', '天文'],
  厝宅: ['生活場域', '室內裝潢'],
  交通: ['交通'],
  地號名: ['地名'],
  讀冊: ['字體排印', '印刷', '書名', '冊名'],
  俗語: ['成語'],
  身軀: ['顏面細節', '眼睛', '目睭', '鼻子', '筋肉', '肌肉', '皺紋'],
  宗教: ['宗教'],
  時間: ['節慶'],
};
const TAIGITV_TAGS = Object.fromEntries(Object.entries(TAIGITV_GROUPS).flatMap(([tag, titles]) => titles.map((title) => [title, tag])));

for (const tag of [...Object.values(KAUTIAN_CATEGORY_TAGS), ...Object.keys(TAIGITV_GROUPS)]) {
  if (!TAG_NAMES.includes(tag)) throw new Error(`official-tags: ${tag} is not one of the site's tags`);
}

// Distinct tags in the site's order, less a group beside its own child (教典 may give the child
// where 台語新詞 or 工藝詞庫 gives the group).
export const inTagOrder = (tags) => withoutCoveredGroups(TAG_NAMES.filter((name) => tags.includes(name)));

// 教典 詞目's 分類 cell ("a,b") → site tags.
export function kautianTags(cell) {
  const categories = cell.split(/[,，]/).map((c) => c.trim()).filter(Boolean);
  return inTagOrder(categories.map((c) => KAUTIAN_CATEGORY_TAGS[c] ?? (isPlaceCategory(c) ? '地號名' : isSayingCategory(c) ? '俗語' : null)));
}

// 台語新詞辭庫 word's tags [{ id, title }] → site tags.
export const taigitvTags = (tags) => inTagOrder(tags.flatMap(({ title }) => TAIGITV_TAGS[title] ?? []));

// 工藝詞庫 word → site tags: its tools and equipment are 家私; product names, materials, techniques
// and jargon get none (they range from bowls to 壽字 motifs, and 頭路 would put 時鐘 among trades).
const KUNGGE_TOOL_TYPES = new Set(['工具', '設備']);
export const kunggeTags = ({ childTypeName }) => (KUNGGE_TOOL_TYPES.has(childTypeName) ? ['家私'] : []);
