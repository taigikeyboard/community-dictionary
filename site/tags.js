// Semantic tags in two levels (roadmap § Two-level tags): groups, each with its finer children, in
// this order. Every name is a headword of the Ministry of Education dictionary (教典), with its Tâi-lô
// reading, except the grammar terms 副詞, 連詞, 助詞 and 疑問詞 (read 文讀; maintainer 2026-12-02) and
// Pokémon, the 師大台文 names' contributor tag made a group as it stood, its name its own reading
// (maintainer 2026-12-04; tagReading leaves it out where it would repeat the name).
// The name is also the key stored in entries and used in routes, so `ja` and `en` are display
// labels only (site/strings.js tagLabel). Entries store the narrowest tag that fits; a group is
// derived from its child, never stored beside it.

export const TAGS = Object.freeze([
  {
    name: '身軀', tl: 'sin-khu', ja: '体', en: 'Body',
    children: [
      { name: '人體', tl: 'jîn-thé', ja: '人体', en: 'Anatomy' },
      { name: '外貌', tl: 'guā-māu', ja: '外見', en: 'Appearance' },
    ],
  },
  {
    name: '病疼', tl: 'pēnn-thiànn', ja: '病気', en: 'Illness',
    children: [
      { name: '病症', tl: 'pēnn-tsìng', ja: '病状', en: 'Ailments' },
      { name: '醫療', tl: 'i-liâu', ja: '医療', en: 'Medical care' },
      { name: '保健', tl: 'pó-kiān', ja: '健康管理', en: 'Health' },
    ],
  },
  {
    name: '食食', tl: 'tsia̍h-si̍t', ja: '食べ物', en: 'Food',
    children: [
      { name: '食物', tl: 'si̍t-bu̍t', ja: '食品', en: 'Foodstuffs' },
      { name: '飲食', tl: 'ím-si̍t', ja: '飲食', en: 'Eating' },
      { name: '點心', tl: 'tiám-sim', ja: 'おやつ', en: 'Snacks' },
      { name: '料理', tl: 'liāu-lí', ja: '料理', en: 'Cooking' },
      { name: '飲料', tl: 'ím-liāu', ja: '飲み物', en: 'Drinks' },
      { name: '早頓', tl: 'tsá-tǹg', ja: '朝食', en: 'Breakfast' },
    ],
  },
  {
    name: '厝宅', tl: 'tshù-the̍h', ja: '住まい', en: 'Home',
    children: [
      { name: '建築', tl: 'kiàn-tio̍k', ja: '建築', en: 'Buildings' },
      { name: '厝邊', tl: 'tshù-pinn', ja: '近所', en: 'Neighbourhood' },
      { name: '稅厝', tl: 'sè-tshù', ja: '賃貸', en: 'Renting' },
    ],
  },
  {
    name: '家私', tl: 'ke-si', ja: '道具', en: 'Tools',
    children: [
      { name: '用具', tl: 'iōng-kū', ja: '日用品', en: 'Household items' },
      { name: '工具', tl: 'kang-kū', ja: '工具', en: 'Tools' },
      { name: '碗箸', tl: 'uánn-tī', ja: '食器', en: 'Tableware' },
    ],
  },
  {
    name: '穿插', tl: 'tshīng-tshah', ja: '衣服・装い', en: 'Clothing',
    children: [
      { name: '衫仔褲', tl: 'sann-á-khòo', ja: '衣服', en: 'Clothes' },
      { name: '珠寶', tl: 'tsu-pó', ja: '宝飾', en: 'Jewellery' },
      { name: '針黹', tl: 'tsiam-tsí', ja: '裁縫', en: 'Sewing' },
      { name: '化妝', tl: 'huà-tsong', ja: '化粧', en: 'Make-up' },
      { name: '保養', tl: 'pó-ióng', ja: 'スキンケア', en: 'Skincare' },
    ],
  },
  {
    name: '交通', tl: 'kau-thong', ja: '交通', en: 'Transport',
    children: [
      { name: '運輸', tl: 'ūn-su', ja: '運輸', en: 'Transport services' },
      { name: '車站', tl: 'tshia-tsām', ja: '駅・空港', en: 'Stations' },
      { name: '道路', tl: 'tō-lōo', ja: '道路', en: 'Roads' },
    ],
  },
  {
    name: '自然', tl: 'tsū-jiân', ja: '自然', en: 'Nature',
    children: [
      { name: '現象', tl: 'hiān-siōng', ja: '自然現象', en: 'Phenomena' },
      { name: '地理', tl: 'tē-lí', ja: '地理', en: 'Geography' },
      { name: '災害', tl: 'tsai-hāi', ja: '災害', en: 'Disasters' },
      { name: '礦物', tl: 'khòng-bu̍t', ja: '鉱物', en: 'Minerals' },
      { name: '天氣', tl: 'thinn-khì', ja: '天気', en: 'Weather' },
      { name: '天文', tl: 'thian-bûn', ja: '天文', en: 'Astronomy' },
      { name: '環境', tl: 'khuân-kíng', ja: '環境', en: 'Environment' },
      { name: '糞埽', tl: 'pùn-sò', ja: 'ごみ', en: 'Waste' },
    ],
  },
  {
    name: '時間', tl: 'sî-kan', ja: '時間', en: 'Time',
    children: [
      { name: '節氣', tl: 'tseh-khuì', ja: '二十四節気', en: 'Solar terms' },
    ],
  },
  {
    name: '地號名', tl: 'tē-hō-miâ', ja: '地名', en: 'Places',
    children: [
      { name: '河川', tl: 'hô-tshuan', ja: '河川', en: 'Rivers' },
      { name: '山脈', tl: 'suann-me̍h', ja: '山脈', en: 'Mountains' },
      { name: '港口', tl: 'káng-kháu', ja: '港', en: 'Ports' },
      { name: '宮廟', tl: 'king-biō', ja: '寺廟', en: 'Temples' },
      { name: '縣市', tl: 'kuān-tshī', ja: '県市', en: 'Counties and cities' },
    ],
  },
  {
    name: '動物', tl: 'tōng-bu̍t', ja: '動物', en: 'Animals',
    children: [
      { name: '魚類', tl: 'hî-luī', ja: '魚介', en: 'Fish and seafood' },
      { name: '鳥類', tl: 'tsiáu-luī', ja: '鳥', en: 'Birds' },
      { name: '獸', tl: 'siù', ja: '獣', en: 'Mammals' },
      { name: '昆蟲', tl: 'khun-thiông', ja: '昆虫', en: 'Insects' },
      { name: '寵物', tl: 'thióng-bu̍t', ja: 'ペット', en: 'Pets' },
    ],
  },
  {
    name: '植物', tl: 'si̍t-bu̍t', ja: '植物', en: 'Plants',
    children: [
      { name: '作物', tl: 'tsok-bu̍t', ja: '作物', en: 'Crops' },
      { name: '花草', tl: 'hue-tsháu', ja: '草花・樹木', en: 'Flowers and trees' },
    ],
  },
  {
    name: '親情', tl: 'tshin-tsîng', ja: '親族', en: 'Family',
    children: [
      { name: '稱呼', tl: 'tshing-hoo', ja: '呼称', en: 'Kinship terms' },
      { name: '家庭', tl: 'ka-tîng', ja: '家庭', en: 'Household' },
      { name: '婚姻', tl: 'hun-in', ja: '結婚', en: 'Marriage' },
    ],
  },
  {
    name: '人物', tl: 'jîn-bu̍t', ja: '人', en: 'People',
    children: [
      { name: '人生', tl: 'jîn-sing', ja: '人生', en: 'Life events' },
      { name: '身世', tl: 'sin-sè', ja: '身の上', en: 'Status' },
      { name: '民族', tl: 'bîn-tso̍k', ja: '民族', en: 'Peoples' },
      { name: '身份', tl: 'sin-hūn', ja: '身分', en: 'Roles' },
      { name: '姓名', tl: 'sènn-miâ', ja: '人名', en: 'Names' },
    ],
  },
  {
    name: '頭路', tl: 'thâu-lōo', ja: '仕事', en: 'Work',
    children: [
      { name: '服務', tl: 'ho̍k-bū', ja: 'サービス業', en: 'Services' },
      { name: '農業', tl: 'lông-gia̍p', ja: '農林業', en: 'Farming' },
      { name: '軍公教', tl: 'kun-kong-kàu', ja: '公務員', en: 'Public service' },
      { name: '漁業', tl: 'hî-gia̍p', ja: '漁業・牧畜', en: 'Fishing and herding' },
    ],
  },
  {
    name: '生理', tl: 'sing-lí', ja: '商売', en: 'Business',
    children: [
      { name: '財務', tl: 'tsâi-bū', ja: '金融', en: 'Finance' },
      { name: '財產', tl: 'tsâi-sán', ja: '財産', en: 'Wealth' },
      { name: '商業', tl: 'siong-gia̍p', ja: '商業', en: 'Commerce' },
      { name: '經濟', tl: 'king-tsè', ja: '経済', en: 'Economy' },
      { name: '公司', tl: 'kong-si', ja: '会社', en: 'Companies' },
    ],
  },
  {
    name: '社會', tl: 'siā-huē', ja: '社会', en: 'Society',
    children: [
      { name: '交陪', tl: 'kau-puê', ja: '付き合い', en: 'Social ties' },
      { name: '法律', tl: 'huat-lu̍t', ja: '法律', en: 'Law' },
      { name: '軍事', tl: 'kun-sū', ja: '軍事', en: 'Military' },
      { name: '政治', tl: 'tsìng-tī', ja: '政治', en: 'Politics' },
      { name: '機關', tl: 'ki-kuan', ja: '官公庁', en: 'Government bodies' },
      { name: '團體', tl: 'thuân-thé', ja: '団体', en: 'Organisations' },
      { name: '國家', tl: 'kok-ka', ja: '国家', en: 'The nation' },
      { name: '外交', tl: 'guā-kau', ja: '外交', en: 'Diplomacy' },
      { name: '民生', tl: 'bîn-sing', ja: '暮らし', en: 'Public life' },
    ],
  },
  {
    name: '讀冊', tl: 'tha̍k-tsheh', ja: '学び', en: 'Learning',
    children: [
      { name: '教育', tl: 'kàu-io̍k', ja: '教育', en: 'Education' },
      { name: '語言', tl: 'gí-giân', ja: '言語', en: 'Language' },
      { name: '學校', tl: 'ha̍k-hāu', ja: '学校', en: 'Schools' },
      { name: '標點', tl: 'piau-tiám', ja: '句読点', en: 'Punctuation' },
    ],
  },
  {
    name: '科技', tl: 'kho-ki', ja: '科学技術', en: 'Technology',
    children: [
      { name: '網路', tl: 'bāng-lōo', ja: 'ネット', en: 'Internet' },
      { name: '工業', tl: 'kang-gia̍p', ja: '工業', en: 'Industry' },
      { name: '工程', tl: 'kang-tîng', ja: '工学', en: 'Engineering' },
      { name: '軟體', tl: 'nńg-thé', ja: 'ソフトウェア', en: 'Software' },
      { name: '資訊', tl: 'tsu-sìn', ja: '情報', en: 'Information' },
      { name: '電腦', tl: 'tiān-náu', ja: 'コンピュータ', en: 'Computers' },
      { name: '科學', tl: 'kho-ha̍k', ja: '科学', en: 'Science' },
    ],
  },
  {
    name: '運動', tl: 'ūn-tōng', ja: 'スポーツ', en: 'Sports',
    children: [
      { name: '野球', tl: 'iá-kiû', ja: '野球', en: 'Baseball' },
      { name: '球類', tl: 'kiû-luī', ja: '球技', en: 'Ball games' },
      { name: '健身', tl: 'kiān-sin', ja: 'フィットネス', en: 'Fitness' },
      { name: '武術', tl: 'bú-su̍t', ja: '武術', en: 'Martial arts' },
      { name: '游泳', tl: 'iû-íng', ja: '水泳', en: 'Swimming' },
    ],
  },
  {
    name: '𨑨迌', tl: 'tshit-thô', ja: '遊び', en: 'Leisure',
    children: [
      { name: '戲劇', tl: 'hì-kio̍k', ja: '演劇・音楽', en: 'Theatre and music' },
      { name: '娛樂', tl: 'gôo-lo̍k', ja: '娯楽', en: 'Entertainment' },
      { name: '藝術', tl: 'gē-su̍t', ja: '芸術', en: 'Arts' },
      { name: '旅行', tl: 'lí-hîng', ja: '旅行', en: 'Travel' },
      { name: '歌', tl: 'kua', ja: '歌', en: 'Songs' },
    ],
  },
  {
    name: '宗教', tl: 'tsong-kàu', ja: '宗教', en: 'Religion',
    children: [
      { name: '神明', tl: 'sîn-bîng', ja: '神々', en: 'Deities' },
      { name: '信徒', tl: 'sìn-tôo', ja: '信者・神職', en: 'Believers and clergy' },
    ],
  },
  { name: '風俗', tl: 'hong-sio̍k', ja: '風俗', en: 'Customs', children: [] },
  {
    name: '心情', tl: 'sim-tsîng', ja: '気持ち', en: 'Feelings',
    children: [
      { name: '心理', tl: 'sim-lí', ja: '心の動き', en: 'Thoughts' },
      { name: '表情', tl: 'piáu-tsîng', ja: '表情', en: 'Expressions' },
      { name: '心境', tl: 'sim-kíng', ja: '心境', en: 'Moods' },
    ],
  },
  {
    name: '性地', tl: 'sìng-tē', ja: '性格', en: 'Personality',
    children: [
      { name: '個性', tl: 'kò-sìng', ja: '個性', en: 'Character' },
      { name: '做人', tl: 'tsò-lâng', ja: '人付き合い', en: 'Conduct' },
      { name: '態度', tl: 'thāi-tōo', ja: '態度', en: 'Manner' },
      { name: '才調', tl: 'tsâi-tiāu', ja: '才能', en: 'Talent' },
      { name: '道德', tl: 'tō-tik', ja: '道徳', en: 'Morals' },
    ],
  },
  {
    name: '動作', tl: 'tōng-tsok', ja: '動作', en: 'Actions',
    children: [
      { name: '勞動', tl: 'lô-tōng', ja: '労働', en: 'Work tasks' },
      { name: '肢體', tl: 'ki-thé', ja: '身振り', en: 'Body movements' },
      { name: '感官', tl: 'kám-kuan', ja: '感覚', en: 'Senses' },
    ],
  },
  {
    name: '形容', tl: 'hîng-iông', ja: '形容', en: 'Descriptions',
    children: [
      { name: '程度', tl: 'thîng-tōo', ja: '程度', en: 'Degree' },
      { name: '數詞', tl: 'sòo-sû', ja: '数詞・量詞', en: 'Numbers and measure words' },
      { name: '形狀', tl: 'hîng-tsōng', ja: '形・大きさ', en: 'Shape and size' },
      { name: '狀態', tl: 'tsōng-thài', ja: '状態', en: 'States' },
      { name: '色水', tl: 'sik-tsuí', ja: '色・匂い', en: 'Colours and smells' },
      { name: '聲音', tl: 'siann-im', ja: '擬声・擬態', en: 'Sounds' },
    ],
  },
  { name: '方位', tl: 'hong-uī', ja: '方位', en: 'Directions', children: [] },
  {
    name: '語詞', tl: 'gí-sû', ja: '機能語', en: 'Function words',
    children: [
      { name: '副詞', tl: 'hù-sû', ja: '副詞', en: 'Adverbs' },
      { name: '連詞', tl: 'liân-sû', ja: '接続詞・前置詞', en: 'Conjunctions' },
      { name: '代名詞', tl: 'tāi-bîng-sû', ja: '代名詞', en: 'Pronouns' },
      { name: '助詞', tl: 'tsōo-sû', ja: '助詞・感動詞', en: 'Particles' },
      { name: '疑問詞', tl: 'gî-būn-sû', ja: '疑問詞', en: 'Question words' },
    ],
  },
  {
    name: '俗語', tl: 'sio̍k-gí', ja: 'ことわざ', en: 'Sayings',
    children: [
      { name: '俗諺', tl: 'sio̍k-gān', ja: 'ことわざ', en: 'Proverbs' },
      { name: '孽譎仔話', tl: 'gia̍t-khiat-á-uē', ja: 'しゃれ言葉', en: 'Wordplay' },
    ],
  },
  { name: '外來語', tl: 'guā-lâi-gí', ja: '外来語', en: 'Loanwords', children: [] },
  { name: 'Pokémon', tl: 'Pokémon', ja: 'ポケモン', en: 'Pokémon', children: [] },
]);

// A site tag's Tâi-lô to show beside its name: null for a contributor's own tag, and for one whose
// reading is its name (Pokémon), which would only repeat it.
export function tagReading(name) {
  const tl = TAG_BY_NAME.get(name)?.tl;
  return tl && tl !== name ? tl : null;
}

// Any site tag, group or child, by name, each group followed by its children.
export const TAG_BY_NAME = new Map(TAGS.flatMap((group) => [[group.name, group], ...group.children.map((child) => [child.name, child])]));

// Every name, in that order: the order official lines store their tags in.
export const TAG_NAMES = Object.freeze([...TAG_BY_NAME.keys()]);

// A group's children's names, by the group's name.
const CHILD_NAMES = new Map(TAGS.map((group) => [group.name, group.children.map((child) => child.name)]));

// A tag and its children's names: the tags a word carries to be listed under it.
export const tagWithChildren = (name) => [name, ...(CHILD_NAMES.get(name) ?? [])];

// `tags` without each group whose own child is also there: the child already says it.
export function withoutCoveredGroups(tags) {
  const present = new Set(tags);
  return tags.filter((name) => !(CHILD_NAMES.get(name) ?? []).some((child) => present.has(child)));
}
