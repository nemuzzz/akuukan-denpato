const fixture={version:1,world:'测试世界',page:'旅人',worldThemes:{'测试世界':'#2563eb','私人世界':'#15803d'},pages:{'测试世界':{
  '旅人':{category:'角色',visibility:'public',html:'<p>她来自<a href="#" data-entry="观星台">观星台</a>。</p><h2>人物概述</h2><p>一位星图绘制师，带着罗盘旅行。</p><pre data-lang="js"><code>const star = 42;</code></pre><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=" style="width:120px" alt="星标"><h3>旅途</h3><p>寻找遗失的天空。</p><details><summary>折叠设定</summary><p>折叠内容也应包含在分享文件。</p></details>',info:{title:'旅人 <星> & 月',image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',caption:'示例图片',fields:[{label:'姓名',value:'旅人'},{label:'故乡',value:'[[观星台]]'}]}},
  '观星台':{category:'地点',visibility:'public',html:'<h2>位置</h2><p>坐落在山顶的天文观测站。<a href="#" data-entry="旅人">旅人</a>曾经来到这里。</p>',info:{title:'观星台',image:'',fields:[{label:'地区',value:'星海'},{label:'缺失词条',value:'[[未创建地点]]'}]}},
  '未公开草稿':{category:'草稿',visibility:'draft',html:'<p>DRAFT_SENTINEL_DO_NOT_EXPORT</p>',info:{title:'未公开草稿',image:'',fields:[]}}
},'私人世界':{'秘密':{visibility:'public',html:'<p>PRIVATE_SENTINEL_DO_NOT_EXPORT</p>',category:'私密'}}}};
const single=buildShareHTML(fixture),all=buildShareHTML(fixture,{all:true}),withDrafts=buildShareHTML(fixture,{includeDrafts:true});
const parsed=new DOMParser().parseFromString(single,'text/html');
const checks=[
  ['当前世界观导出不含其他世界内容',!single.includes('PRIVATE_SENTINEL_DO_NOT_EXPORT')&&!single.includes('私人世界')],
  ['默认导出自动过滤草稿词条',!single.includes('DRAFT_SENTINEL_DO_NOT_EXPORT')&&!single.includes('未公开草稿')],
  ['勾选包含草稿时正常导出草稿',withDrafts.includes('DRAFT_SENTINEL_DO_NOT_EXPORT')],
  ['全部世界观导出包含全部公开词条',new DOMParser().parseFromString(all,'text/html').querySelectorAll('.entry').length===3],
  ['代码块与图片宽度样式在只读分享中保留',!!parsed.querySelector('pre[data-lang="js"] code')&&parsed.querySelector('.prose img')?.style.width==='120px'],
  ['图片嵌入且无外部资源依赖',parsed.querySelector('.info img').src.startsWith('data:image/')&&!parsed.querySelector('script[src],link[rel=stylesheet],img[src^="http"]')],
  ['无脚本时全部正文已在 HTML 中',parsed.querySelectorAll('.entry:not([hidden])').length===2&&parsed.body.textContent.includes('坐落在山顶')],
  ['所有站内跳转均有目标',Array.from(parsed.querySelectorAll('a[href^="#"]')).every(a=>parsed.getElementById(a.getAttribute('href').slice(1)))],
  ['未创建词条显示提示',parsed.querySelector('.unavailable')?.textContent==='未创建地点'],
  ['卡片标题正确转义',parsed.querySelector('.info h2').textContent==='旅人 <星> & 月'],
  ['无编辑入口或本地数据库逻辑',!parsed.querySelector('input[type=file],[contenteditable=true]')&&!single.includes('indexedDB')&&!single.includes('localStorage')]
];
document.querySelector('#results').textContent=checks.map(([name,passed])=>(passed?'PASS':'FAIL')+' '+name).join('\n');
const frame=document.querySelector('#preview');frame.srcdoc=single;
const fallback=document.querySelector('#fallback');fallback.srcdoc=single;
