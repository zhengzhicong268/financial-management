import { describe, expect, it } from 'vitest'
import { CompaniesService } from '../src/modules/companies/companies.service'

const input = { companyName: '示例企业有限公司', username: 'founder01', name: '创始人', password: 'Abc123' }

describe('公司自助创建开关（ALLOW_COMPANY_CREATION）', () => {
  it('关闭开关时禁止公开创建企业且不会访问数据库写表', async () => {
    const prisma = { company: { findUnique: () => { throw new Error('不应触发查库') }, create: () => { throw new Error('不应建公司') } } }
    const config = { get: (key: string) => (key === 'ALLOW_COMPANY_CREATION' ? false : undefined) }
    const passwords = { hash: async () => 'hash' }
    const svc = new CompaniesService(prisma as never, config as never, passwords as never)

    expect(svc.publicConfig().allowCompanyCreation).toBe(false)
    await expect(svc.registerCompany(input)).rejects.toMatchObject({
      status: 403,
      response: expect.objectContaining({ code: 'COMPANY_CREATION_DISABLED' }),
    })
  })

  it('开启开关时对外报告可创建（默认 true）', () => {
    const config = { get: (_key: string, fallback: boolean) => fallback }
    const svc = new CompaniesService({} as never, config as never, {} as never)
    expect(svc.publicConfig().allowCompanyCreation).toBe(true)
  })
})
