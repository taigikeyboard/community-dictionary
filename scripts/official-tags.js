import { TAG_NAMES, withoutCoveredGroups } from '../site/tags.js';

// The official sources' own categories → the site's tags (site/tags.js), for the importer
// (scripts/import-official.js, maintainer 2026-12-01). Each maps to the narrowest tag that fits, a
// child where one does, else its group (roadmap § Two-level tags, docs/tags/children.tsv). 教典's
// 分類 map began as the one iTaigi's words were tagged with (the since-deleted
// scripts/classify-itaigi.js, 86735cf7); 台語新詞辭庫's tags are mapped here by hand, titles of under
// 20 words folded into a related child or left at the group.
// Categories left out say nothing about meaning (泛稱, 相關用語, 生活狀況, 詈語, …),
// or group words by topic, not meaning (台語新詞's countries hold 拜登 and 漢堡, 流行語 社畜, 生物 木棉花).

const KAUTIAN_CATEGORY_TAGS = {
  生理構造: '人體', 體態樣貌: '外貌', 傷疾病痛: '病症', 醫療保健: '醫療',
  '食物、飲料、煙酒': '食物', 飲食行為: '飲食', 飲食物具: '碗箸',
  '建築物、結構': '建築', 居住環境: '厝邊', '房屋租賃、搬遷': '稅厝',
  生活用品: '用具', 生產工具: '工具',
  衣帽鞋襪: '衫仔褲', 珠寶飾品: '珠寶', '理容、化妝': '化妝', 縫紉洗熨: '針黹',
  '交通、運輸': '運輸', '道路、橋梁': '道路', 旅運設施: '車站',
  天文: '天文', 地理: '地理', 自然現象: '現象', 氣候溫度: '天氣', 資源礦物: '礦物', 災禍: '災害', 廢棄物: '糞埽',
  時間節令: '時間', 節氣: '節氣',
  舊地名: '地號名', 山脈: '山脈', 河川: '河川', 海港: '港口', 廟宇: '宮廟',
  魚蝦海獸: '魚類', 禽類: '鳥類', 獸類: '獸', 昆蟲類: '昆蟲', '爬蟲、兩棲類': '動物', 其他動物: '動物', '動物形體、行為': '動物',
  花草樹木: '花草', '植物形體、狀態': '植物', 蔬果作物: '作物',
  '宗族、家庭': '家庭', 稱謂輩分: '稱呼', '性別、婚姻': '婚姻',
  '地位、身世、背景': '身世', '人種、民族': '民族', 生養老死: '人生',
  服務業及其他: '服務', 軍公教業: '軍公教', 農林業: '農業', 漁牧業: '漁業',
  商業: '商業', '財務單位、活動': '財務', 錢財資產: '財產',
  政治: '政治', 法律: '法律', 外交: '外交', 軍事: '軍事', '國家、社會、民眾': '國家', 組織團體: '團體', 交際應酬: '交陪',
  '教育、學術': '教育', '語言、文字、符號': '語言', 文教處所: '學校',
  '科技、工業': '工業', '郵電、網路': '網路',
  '體育、運動': '運動',
  '休閒、娛樂': '娛樂', '戲劇、音樂': '戲劇', '文學、藝術': '藝術', 旅行: '旅行',
  '神明、鬼怪、教派': '神明', '神職、神巫、信徒': '信徒',
  婚喪喜慶: '風俗', '相關器具、活動': '風俗',
  心理活動: '心理', 心理狀態: '心境', '反應、表情': '表情',
  個性風格: '個性', 氣質態度: '態度', 才智能力: '才調', 道德評價: '道德', 待人處事: '做人',
  '一般動詞-行為動詞': '動作', '一般動詞-靜態動詞': '動作', '一般動詞-活動動詞': '動作', 肢體動作: '肢體', 感官動作: '感官', 生活勞動: '勞動',
  '性質、程度': '程度', '顏色、氣味': '色水', '擬聲、擬態': '聲音', '形貌、體積': '形狀', '數詞、量詞': '數詞',
  '境況、狀態-擬人': '狀態', '境況、狀態-擬物': '狀態', '境況、狀態-擬事': '狀態',
  空間方位: '方位',
  副詞: '副詞', '連詞、介詞': '連詞', 代名詞: '代名詞', '助詞、嘆詞': '助詞', 疑問詞: '疑問詞',
  外來詞: '外來語',
};
// station-name categories (捷運 / 臺鐵 lines) are stations and place names; county names are 縣市
const isStationCategory = (category) => /捷運|輕軌|幹線|支線|南迴線|林業鐵路/.test(category);
const isCountyCategory = (category) => /[縣市]$/.test(category);
// the 附錄 俗諺 are indexed by the first character's strokes (首字一畫 … 首字其他筆畫, maintainer
// 2026-12-02); the 百家姓 use bare stroke counts (二畫 … 其他筆畫) and are 姓名 (maintainer 2026-12-03)
const isSayingCategory = (category) => category.startsWith('首字');
const isSurnameCategory = (category) => /^([一二三四五六七八九十]+|其他筆)畫$/.test(category);

const TAIGITV_GROUPS = {
  運動: [
    '體育', '亞運比賽項目', '2024巴黎奧運台灣隊參賽項目', '田徑', '滑輪運動', '教練', '賽制', '體操', '體育項目', '裁判', '射箭', '馬術',
    '智力運動', '冬奧比賽項目', '射擊', '自由車', '電競', '場務', '滑板', '運動分類', '競技舞蹈', '街舞', '極限運動', '運動舞蹈', '運動器材',
    '體育器材',
  ],
  野球: [
    '棒球', '野球', '野球數據', '投手', '球種', '進攻', '守備', '野手', '投手分工', '投手風格', '打擊數據', '出手方式', '球員身份', '球團人員',
  ],
  球類: ['球類運動', '籃球', '足球', '跤球'],
  健身: ['健身', '有氧運動'],
  武術: ['武藝運動', '武術', '空手道', '跆拳道', '角力', '相偃', '擊劍'],
  游泳: ['水上運動', '游泳', '划船'],
  食食: ['食食', '飲食', '速食', '食品營養素'],
  食物: ['食物', '水果', '肉', '黃豆製品'],
  點心: ['甜品', '小吃', '零食', '麵包', '麭', '馬鈴薯'],
  料理: ['料理', '料理方式', '炸物', '糋路', '調味料', '沾醬', '搵料'],
  飲料: ['飲料', '咖啡', '茶', '乳製品'],
  早頓: ['早餐店'],
  用具: ['生活用品', '料理工具', '寵物用品', '動物伴用品'],
  衫仔褲: ['穿著', '穿插'],
  化妝: ['美妝保養', '化妝品', '化妝用具', '化妝刷具', '化妝筅', '妝法', '妝容', '底妝', '定妝', '美甲', '化妝形容'],
  保養: ['護膚保養品'],
  科技: ['科技'],
  網路: ['網路', '社群媒體'],
  工業: ['工業', '半導體'],
  工程: ['工程'],
  軟體: ['軟體'],
  資訊: ['資訊'],
  電腦: ['電腦', '硬體', '科技產品'],
  科學: ['科學', '化學', '物理'],
  病症: ['傷病', '新冠肺炎', '癌症', '禽流感'],
  醫療: ['醫療', '醫藥', '醫美'],
  保健: ['健康'],
  動物: ['動物'],
  寵物: ['寵物', '動物伴'],
  植物: ['植物'],
  身份: ['身分', '學生'],
  姓名: ['人名'],
  民族: ['民族'],
  家庭: ['育兒', '飼囝'],
  婚姻: ['婚姻'],
  法律: ['法律', '治安', '警察', '毒品', '弊案', '消防'],
  軍事: ['軍事', '俄烏戰爭', '露烏戰爭', '資訊戰'],
  政治: ['政治', '兩岸'],
  團體: ['組織'],
  民生: ['民生', '公共設施', '社會新聞', '媒體'],
  商業: ['商業', '品牌名', '物流'],
  經濟: ['經濟', '消費'],
  頭路: ['工藝', '傳統產業'],
  農業: ['農業'],
  漁業: ['畜牧'],
  戲劇: ['音樂', '影視'],
  娛樂: ['娛樂', '休閒活動'],
  藝術: ['藝文'],
  災害: ['災害', '地動', '地震'],
  天氣: ['氣象', '氣候變遷'],
  天文: ['天文'],
  環境: ['環境', '生態'],
  糞埽: ['垃圾', '糞埽'],
  建築: ['室內裝潢'],
  厝邊: ['生活場域'],
  交通: ['交通'],
  地號名: ['地名'],
  讀冊: ['書名', '冊名'],
  語言: ['字體排印', '印刷'],
  俗語: ['成語'],
  人體: ['鼻子', '筋肉', '肌肉'],
  外貌: ['顏面細節', '皺紋', '眼睛', '目睭'],
  神明: ['宗教'],
  時間: ['節慶'],
};
const TAIGITV_TAGS = Object.fromEntries(Object.entries(TAIGITV_GROUPS).flatMap(([tag, titles]) => titles.map((title) => [title, tag])));

// Children no source category reaches (maintainer 2026-12-03): the words that are one, by Hanji. The
// child joins the line's tags and replaces those in `narrows`: its broader siblings (an agency's 政治 or
// 團體, a song's 戲劇) and two stray 教典 tags (立法院 方位, 臺電 網路); the line's other tags stay.
const WORD_CHILDREN = {
  機關: {
    narrows: ['政治', '團體', '國家', '方位'],
    words: [
      '政府', '政府機關', '政府單位', '政府機構', '中央政府', '地方政府', '公所', '區公所', '鄉公所', '鎮公所', '市公所', '縣政府', '縣府', '市政府', '直轄市政府', '官府', '國府', '總督府', '臺灣總督府',
      '行政院', '立法院', '立院', '司法院', '考試院', '監察院', '中研院', '法院', '地檢署', '警政署', '公署',
      '國會', '議會', '臺灣議會', '縣議會', '市議會', '直轄市議會', '鄉民代表會', '市民代表會',
      '外交部', '教育部', '交通部', '國安會', '國安局', '國發會', '國科會', '陸委會', '勞委會', '農委會', '經建會', '文建會', '體委會', '中選會',
      '民航局', '民政局', '環保局', '人事局', '工務局', '氣象局', '中央氣象局', '國稅局', '公賣局', '林務局', '警察局', '警局', '消防局', '衛生局', '電信局',
    ],
  },
  公司: { narrows: ['商業', '網路'], words: ['公司', '會社', '臺電', '台積電', '中油'] },
  標點: {
    narrows: ['語言'],
    words: [
      '標點', '標點符號', '句點', '逗點', '頓號', '撇頓點', '長頓點', '分號', '冒號', '引號', '夾注號', '註解號', '括號', '問號', '感嘆號', '驚嘆號',
      '轉折號', '刪節號', '書名號', '專名號', '間隔號', '連接號',
    ],
  },
  歌: {
    narrows: ['戲劇'],
    words: [
      '歌', '歌仔', '歌曲', '歌詞', '歌譜', '歌詩', '歌謠', '民歌', '民間歌謠', '傳統歌謠', '小調歌曲', '國歌', '情歌', '山歌', '囡仔歌',
      '育囡仔歌', '育囝歌', '褒歌', '相褒歌', '唸歌', '唸歌仔', '客家歌仔', '臺灣歌仔', '歌仔簿', '歌仔冊',
    ],
  },
};
const WORD_CHILD = new Map(Object.entries(WORD_CHILDREN).flatMap(([child, { words }]) => words.map((word) => [word, child])));

for (const tag of [...Object.values(KAUTIAN_CATEGORY_TAGS), ...Object.keys(TAIGITV_GROUPS), ...Object.keys(WORD_CHILDREN), ...Object.values(WORD_CHILDREN).flatMap((c) => c.narrows)]) {
  if (!TAG_NAMES.includes(tag)) throw new Error(`official-tags: ${tag} is not one of the site's tags`);
}

// Distinct tags in the site's order, less a group beside its own child (教典 may give the child
// where 台語新詞 or 工藝詞庫 gives the group).
export const inTagOrder = (tags) => withoutCoveredGroups(TAG_NAMES.filter((name) => tags.includes(name)));

// One 教典 分類 → its site tags (none, one, or a station's two).
export function categoryTags(category) {
  if (KAUTIAN_CATEGORY_TAGS[category]) return [KAUTIAN_CATEGORY_TAGS[category]];
  if (isStationCategory(category)) return ['車站', '地號名'];
  if (isCountyCategory(category)) return ['縣市'];
  if (isSurnameCategory(category)) return ['姓名'];
  return isSayingCategory(category) ? ['俗諺'] : [];
}

// 教典 詞目's 分類 cell ("a,b") → its categories.
export const splitCategories = (cell) => cell.split(/[,，]/).map((c) => c.trim()).filter(Boolean);

// 教典 詞目's 分類 cell → site tags.
export const kautianTags = (cell) => inTagOrder(splitCategories(cell).flatMap(categoryTags));

// 台語新詞辭庫 word's tags [{ id, title }] → site tags.
export const taigitvTags = (tags) => inTagOrder(tags.flatMap(({ title }) => TAIGITV_TAGS[title] ?? []));

// 工藝詞庫 word → site tags: its tools and equipment are 工具 (家私); product names, materials,
// techniques and jargon get none (they range from bowls to 壽字 motifs, and 頭路 would put 時鐘 among
// trades).
const KUNGGE_TOOL_TYPES = new Set(['工具', '設備']);
export const kunggeTags = ({ childTypeName }) => (KUNGGE_TOOL_TYPES.has(childTypeName) ? ['工具'] : []);

// A line's tags, with the child its Hanji names in WORD_CHILDREN (歌: 戲劇 → 歌).
export function withWordChild(hanji, tags) {
  const child = WORD_CHILD.get(hanji);
  if (!child) return tags;
  const { narrows } = WORD_CHILDREN[child];
  return inTagOrder([child, ...tags.filter((tag) => !narrows.includes(tag))]);
}
