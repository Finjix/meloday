const moodPatterns = [
  ["平静", /平静|安静|宁静|安宁|放松|轻松|释然|舒缓|从容|治愈|calm|peaceful|relax/i],
  ["愉快", /愉快|欢快|高兴|快乐|开心|兴奋|雀跃|喜悦|明亮|活力|happy|joy|cheerful/i],
  ["温暖", /温暖|温柔|温馨|柔和|感动|感激|感恩|欣慰|温情|warm|tender|grateful/i],
  ["期待", /期待|希望|憧憬|向往|盼望|hopeful|optimistic/i],
  ["怀念", /怀念|思念|怀旧|思乡|想念|nostalg/i],
  ["低落", /低落|失落|难过|悲伤|忧伤|忧郁|孤独|委屈|伤感|沮丧|惆怅|sad|lonely|melanchol/i],
  ["焦虑", /焦虑|紧张|忐忑|担心|担忧|不安|压力|害怕|恐惧|anxious|nervous|worried/i],
  ["疲惫", /疲惫|疲倦|疲累|倦怠|劳累|无力|tired|exhaust/i],
  ["生气", /生气|愤怒|气愤|恼火|烦躁|不满|anger|angry|irritat/i],
] as const;

function matchedTags(text: string): string[] {
  return moodPatterns
    .map(([tag, pattern]) => ({ tag, position: text.search(pattern) }))
    .filter(({ position }) => position >= 0)
    .sort((a, b) => a.position - b.position)
    .map(({ tag }) => tag);
}

export function describeMood(description: string) {
  const tags = matchedTags(description);
  const finalPhrase = description.split(/转为|转向|变得|变成|最后|最终|回归|归于|趋于/).at(-1) ?? description;
  const primary = matchedTags(finalPhrase)[0] ?? tags[0] ?? "未分类";
  const intensity = /强烈|格外|非常|极其|分外|特别|浓烈|十分/.test(finalPhrase) ? "强烈"
    : /有点|有些|一点|略微|略带|稍微|轻微|淡淡|些许/.test(finalPhrase) ? "轻微" : null;
  return { primary, tags: tags.length ? tags : [primary], intensity };
}
