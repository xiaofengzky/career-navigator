# Career Navigator

个人职业探索与转型求职平台。当前仓库从岗位数据雷达模块开始，采用轻量静态前端 + Vercel Functions。

## 当前能力

- 读取 Greenhouse、Lever、Ashby 的公开招聘板 JSON 接口
- 将不同 ATS 的职位归一化为统一数据结构
- 官方原始职位链接、来源招聘板、发布时间与本次核验时间
- 地点/关键词筛选与兴趣/现实转型双通道匹配
- 默认兴趣方向与现实可转型方向各占 50% 的推荐排序
- 浏览器本地保存招聘板配置；不上传个人资料

## 本地运行

需要 Node.js 18+。静态页面可由 Vercel 提供；API 使用 Vercel Functions。

```bash
npm install
npm run dev
```

## 初始招聘板

- WeRide 文远知行（Lever）：`https://jobs.lever.co/weride`
- Applied Intuition（Ashby）：`https://jobs.ashbyhq.com/applied`

页面也允许添加其他 Greenhouse / Lever / Ashby 招聘板。

## 数据与限制

- 只请求企业公开招聘板接口，不登录、不绕过验证码、不抓取 BOSS/智联/猎聘等需要授权的平台。
- 目前没有全网职位搜索；必须知道企业 ATS 招聘板地址及其 slug。
- 暂不支持 Workday、SmartRecruiters 等系统；后续按适配器扩展。
- 职位数据是接口抓取时的快照。职位是否仍可申请，应以企业官方职位页面为准。
- 配置暂存在当前浏览器 localStorage；还没有账户、云端数据库或跨设备同步。

## API

`POST /api/jobs`，JSON body：

```json
{
  "boards": [
    { "url": "https://jobs.lever.co/weride", "company": "WeRide" },
    { "url": "https://jobs.ashbyhq.com/applied", "company": "Applied Intuition" }
  ]
}
```

返回 `{ jobs, boards, fetchedAt, errors }`。