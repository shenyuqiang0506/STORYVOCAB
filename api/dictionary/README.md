# 内置英汉词典

数据来自 [ECDICT](https://github.com/skywind3000/ECDICT/tree/39cfb9672c0906b63569e0453c2e6abfb9ab182a) 的 `ecdict.csv`，许可见 [LICENSE](LICENSE)。
收录 58,226 个有中文释义的英文词条。按考试词表、柯林斯等级、牛津词表，或 BNC / COCA 前 50,000 名筛选。
归档是 gzip 压缩的 JSON，键为小写词形，值为音标和中文释义。词典在服务器本地读取。

## 备考参考词表

从上述固定版本的 `ecdict.csv` 提取 `cet4`、`cet6`、`ky` 三类标签，只保留内置词典有释义且可用于练习的单词。标签可重叠，四级 3,846 词、六级 5,406 词、考研 4,801 词，合并去重后 6,158 词。标签仅供备考参考，不代表官方完整考纲。

在仓库根目录执行 `python3 api/dictionary/build-exam-words.py /path/to/ecdict.csv`。脚本校验源文件 SHA-256 并重新生成 `shared/exam-words.json`，其中保留来源链接、MIT 许可和分组后的词头。浏览器单独加载该文件，筛选与随机抽词均在本地完成。
