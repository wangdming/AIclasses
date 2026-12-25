export const origin = 'https://www.wswy.top';
export const repo = 'https://github.com/wangdming/AIclasses';
export const company = '苏州唯实启维人工智能科技有限公司';
export const productPath = '/keyeshixiu.html';
const site = { '@type': 'WebSite', '@id': origin + '/#website', name: '课业时修',
  url: origin + '/', inLanguage: 'zh-CN', publisher: { '@id': origin + '/#publisher' } };
const publisher = { '@type': 'Organization', '@id': origin + '/#publisher', name: company, logo: origin + "/logo.png", url: site.url };

export function metadata(path, title, description, escapeHtml) {
  const url = origin + path;
  const graph = [publisher, site, {
    '@type': 'WebPage', '@id': url + '#page', url, name: title, description,
    inLanguage: 'zh-CN', isPartOf: { '@id': site['@id'] },
    ...(path === productPath ? { mainEntity: {
      '@type': 'SoftwareApplication', name: '课业时修', applicationCategory: 'EducationalApplication',
      operatingSystem: '微信小程序', url, publisher: { '@id': publisher['@id'] }
    }} : {})
  }];
  const json = JSON.stringify({'@context':'https://schema.org','@graph':graph}).replaceAll('<', '\\u003c');
  return `<title>${escapeHtml(title)}</title>
<link rel="canonical" href="${url}">
<meta property="og:image" content="${origin}/logo.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="课业时修">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${url}">
<script type="application/ld+json">${json}</script>`;
}

// Explicit editorial selection. Never discover pages by scanning the deployment directory.
export const publicPaths = ['/', productPath, '/docs/four-stages.html', '/docs/programming.html',
  '/docs/painting.html', '/docs/music.html', '/docs/teachers.html'];
export const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${publicPaths.map(path => '  <url><loc>' + origin + path + '</loc></url>').join('\n')}
</urlset>
`;
export const robots = `User-agent: *
Allow: /
Disallow: /grading-api/
Disallow: /api/

Sitemap: ${origin}/sitemap.xml
`;

export const intro = `<h1><img src="/logo.png" width="44" height="44" style="vertical-align:middle;margin-right:.3em" alt="">课业时修</h1>
  <section>
    <h2>中小学教师作业管理与学情分析</h2>
    <div class="catalog-links">
      <a href="${productPath}">课业时修 <small>微信小程序使用说明</small></a>
      <a href="/grading/teacher.html">教师工作台 <small>登录后查看班级作业</small></a>
      <a href="${repo}">AIclasses <small>GitHub 开源项目</small></a>
    </div>
    <p>课业时修是${company}面向中小学教师的网站。配套微信小程序「课业时修」帮助老师布置和收取作业，老师可在网页工作台复核批改建议、查看学生学情。</p>
  </section>`;

export const product = `<main id="top" class="catalog shell">
  <h1><img src="/logo.png" width="44" height="44" style="vertical-align:middle;margin-right:.3em" alt="">课业时修 · 微信小程序</h1>
  <section>
    <h2>老师用手机收作业，怎样核对谁交了？</h2>
    <p>课业时修是${company}面向中小学教育提供的教辅工具，支持微信小程序与<a href="/">网页工作台</a>。老师在微信里布置和收取作业，也可以在电脑上查看收件记录和复核批改建议。</p>
    <p>例如，两个班都做同一份练习，老师可以先按班级找到当天的作业，再逐班核对提交情况。遇到漏交或补交，先确认作业日期、班级和提交状态。</p>
  </section>
  <section>
    <h2>从布置作业到课堂讲评</h2>
    <div class="catalog-links">
      <div><h3>教师布置</h3><p>选定班级和日期，写清需要完成的内容及拍照要求。发布前核对接收范围。</p></div>
      <div><h3>家长提交</h3><p>学校开放拍照提交后，家长绑定学生，选择对应作业。上传照片后还要确认提交，再查看提交状态。</p></div>
      <div><h3>教师复核</h3><p>将识读内容与原作业对照，确认错因和评分。对照多次作业记录，判断哪些问题需要全班讲评。</p></div>
    </div>
  </section>
  <section>
    <h2>AI 会直接决定学生的成绩吗？</h2>
    <p>识读、分组和评分结果供教师参考。照片模糊、缺页或答案有歧义时，老师需要核对原作业。学生身份和最终评价由教师确认。</p>
  </section>
  <section>
    <h2>在哪里使用和了解项目？</h2>
    <p>官网与微信小程序均使用「课业时修」。官网地址为 <a href="/">www.wswy.top</a>。小程序开放情况以微信端和学校通知为准。</p>
    <p>AIclasses 收录了网站、小程序和作业服务的开源实现。开发演示请使用虚构数据。</p>
    <div class="catalog-links"><a href="/grading/teacher.html">进入教师工作台</a><a href="${repo}">查看 GitHub 源码</a><a href="/#courses">浏览 AI 课程方案</a></div>
  </section>
</main>`;
