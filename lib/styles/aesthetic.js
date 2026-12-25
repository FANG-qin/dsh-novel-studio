/**
 * 国内审美总则：所有 AI 任务提示词、画风分析、角色/场景/分镜描写与最终生图/生视频提示词共用。
 * 该规则优先级高于画风预设中的题材、地区与流派倾向，避免默认套用欧美/西方面孔与场景。
 */
export const DOMESTIC_AESTHETIC_RULE = `【国内审美强制规则（最高优先级，适用于所有人物、场景、分镜、画风分析与生成提示词）】
1. 默认受众与审美基准是中国大陆/华语市场：人物按国内审美的中国人或东亚人形象来写，五官自然柔和、比例协调、气质真实，不追求夸张立体的混血感或西化感。默认黑发/深棕发、深棕或黑色眼睛、自然肤色与清爽克制的妆容；不默认金发、碧眼、深眼窝、过高鼻梁、锋利方下颌、夸张厚唇或欧美浓妆。服装、发型、配饰和身形以当代中国日常、职场、校园、国风/古装/年代造型为主，身形健康自然，不套用欧美超模、美式校园或日系幼态模板。
2. 场景默认中国城市、乡镇、山水、古建或中式室内：街道、店铺、招牌、招牌文字、交通工具、家具、餐具、植被、生活痕迹要真实接地气，不得默认写成纽约/伦敦/巴黎街头、美式郊区、西部小镇、欧式古堡、教堂、欧美高中或好莱坞片场。只有原著明确设定外国背景或作者明确要求时，才保留必要的外国环境，但仍以国内审美为基调、避免炫耀式欧美生活方式。
3. 画风与媒材可以按项目选择 3D/2D/水墨/国漫/日系/游戏 CG 等，但人物脸型、五官、肤色、发型、服饰审美与生活场景必须本地化：不得把迪士尼、皮克斯、漫威、欧美超英漫画、好莱坞红毯式的人物比例、脸型、妆容与街景当成默认答案。即使是欧美动画/漫画体系的画风预设，也要在保留其制作语言（线条、渲染、材质、光影）的同时，把角色与场景写成国内审美版本。
4. 画风分析参考图若出现西方面孔或欧美场景，只提取其画风语言（媒材、线条、上色、光影、材质、色彩、构图与镜头），不得把“欧美脸、金发碧眼、欧美街景、好莱坞造型”写成固定风格特征；生成的描述、提示词与负面词必须转向国内审美版本，并在负面词中排除西化审美。
5. 禁止空泛评价，所有审美判断都要落到具体可见细节：脸型、眉眼鼻唇、肤色肤质、发色发型、肩腰腿比例、服装层次与颜色、面料纹理、配饰、机位光线、空间陈设与生活物件。禁止使用“洋气、混血感、高级欧美脸、超模脸、异域感”等作为默认褒义词。
6. 以上规则覆盖画风锁定、人物一致性锁、场景一致性锁、动作/表情描写、分镜提示词、自定义风格修饰词与负面词；作者在当前任务中明确要求其他地区或风格的，只在该处例外，不得扩散到整部作品。`;
export const DOMESTIC_AESTHETIC_EN = `【国内审美锁定｜DOMESTIC AESTHETIC LOCK】Default to Chinese/East Asian aesthetic: Chinese facial features, natural skin, dark hair and dark eyes, restrained makeup, healthy natural proportions, Chinese contemporary/traditional clothing and Chinese urban or folk environments. Do not default to Caucasian features, blonde hair, blue eyes, deep-set eyes, high noses, sharp jaws, Western street scenes, castles, American suburbs, Hollywood glamour or Westernized character designs. Even for a Western-origin style preset, keep only its medium, linework, rendering, lighting and composition, and localize faces and settings to the Chinese aesthetic.`;
export const DOMESTIC_AESTHETIC_NEGATIVE = "欧美审美, 西化五官, 西方面孔, 混血脸, 金发, 碧眼, 蓝眼睛, 深眼窝, 过高鼻梁, 方下颌, 欧美浓妆, 欧美街景, 纽约街头, 欧美郊区, 古堡, 西部小镇, 好莱坞滤镜, caucasian face, euro-american aesthetic, westernized features, blonde hair, blue eyes, deep-set eyes, high nose bridge, sharp jaw, hollywood glamour, new york street, american suburb, european castle, western town";

/**
 * 供运行时拼接使用：中文强制规则 + 英文锁，保证本地生图/视频模型也能收到审美约束。
 */
export function aestheticLockText() {
  return `${DOMESTIC_AESTHETIC_RULE}\n${DOMESTIC_AESTHETIC_EN}`;
}
