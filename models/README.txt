Folia 分析模型说明
==================

这个目录现在只带一份说明：两个权重不再随安装包分发，由用户自备。

获取方式（三选一）
  1. 应用内：设置 → 高级 → 外部组件 → 点「下载」。地址只来自程序自带的
     shared/modelManifest.json 清单，下载后逐个文件校验 sha256。
  2. 导入已有副本：同一页点「导入…」，选文件或文件夹，校验通过才会放进
     <userData>/components/models/。
  3. 自己放：点「打开所在文件夹」，把文件按下面的名字放进去，再点「重新检测」。

两个权重
  beat_this-wgsl.bin（41,102,271 字节）
    automix 拍点、Beat FX / 智能动感模式依赖它。缺失时这些功能退化，播放不受影响。
  htdemucs-wgsl.bin（91,838,176 字节）
    人声/伴奏分离（K 歌、伴奏轨、表现模式）依赖它。缺失时只影响分离相关功能，
    播放、歌词与可视化不受影响。

校验（可选；文件被截断时不会报错，只会算错结果）
  beat_this-wgsl.bin   41,102,271 字节  sha256 6365ae5ba2e42922772da01fbfd0bde8dd20b7362a679018e78a5f251fe8a967
  htdemucs-wgsl.bin    91,838,176 字节  sha256 27d5331a74a4e23b18172b3d59d0378e698fd79bc0d0fed3316da77e3a37d8d1

两个模型都是 MIT 许可，来源与张量约定见 shared/modelManifest.json。
开发期想重新拉取，跑 `node build/fetchModels.mjs`（默认两个都拉并校验）。
