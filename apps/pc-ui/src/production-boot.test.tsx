import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ProductionBoot } from './ProductionBoot'
import { ProductionShell } from './ProductionShell'
import type { PcActionRequest } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

const originalClipboard = navigator.clipboard

function setClipboard(value: { writeText?: (text: string) => Promise<void> } | undefined) {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value,
  })
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: originalClipboard,
  })
})

describe('ProductionBoot (v3 p01 / p02)', () => {
  it('p01 启动态渲染第三版浅色界面、不编造进度百分比，并透传顶栏窗口按钮', () => {
    const run = vi.fn<(request: PcActionRequest) => Promise<boolean>>().mockResolvedValue(true)
    const { container } = render(<ProductionBoot run={run} />)

    const boot = screen.getByTestId('v3-boot')
    expect(boot).toHaveClass('v3', 'lit', 'boot0')
    expect(boot).not.toHaveClass('dim')

    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('正在把桌子摆好')
    expect(status.textContent).not.toMatch(/\d+%/)
    expect(container.querySelector('.line1.run')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '最小化' }))
    fireEvent.click(screen.getByRole('button', { name: '最大化或还原' }))
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))

    expect(run).toHaveBeenNthCalledWith(1, { command: 'window.minimize', payload: {} })
    expect(run).toHaveBeenNthCalledWith(2, { command: 'window.maximize', payload: {} })
    expect(run).toHaveBeenNthCalledWith(3, { command: 'window.close', payload: {} })
  })

  it('无宿主 run 时不渲染顶栏窗口按钮和打开日志文件夹按钮', () => {
    const onRetry = vi.fn()
    render(<ProductionBoot error="本机服务未响应" onRetry={onRetry} />)

    expect(screen.queryByRole('button', { name: '最小化' })).toBeNull()
    expect(screen.queryByRole('button', { name: '最大化或还原' })).toBeNull()
    expect(screen.queryByRole('button', { name: '关闭' })).toBeNull()
    expect(screen.queryByRole('button', { name: '打开日志文件夹' })).toBeNull()
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '复制错误信息' })).toBeInTheDocument()
  })

  it('p02 失败态展示真实原因与三个按钮，且复制成功才改字、重试后复位', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
    setClipboard({ writeText })

    const run = vi.fn<(request: PcActionRequest) => Promise<boolean>>().mockResolvedValue(true)
    const onRetry = vi.fn()
    render(<ProductionBoot error="IPC 连接超时" onRetry={onRetry} run={run} />)

    const boot = screen.getByTestId('v3-boot')
    expect(boot).toHaveClass('v3', 'lit', 'boot0')

    const alert = screen.getByRole('alert')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('主持服务没起来')
    expect(alert).toHaveTextContent('IPC 连接超时。已存进度不受影响。')
    expect(alert.textContent).not.toContain('--legacy-wpf')

    fireEvent.click(screen.getByRole('button', { name: '打开日志文件夹' }))
    expect(run).toHaveBeenCalledWith({ command: 'settings.open-logs-folder', payload: {} })

    fireEvent.click(screen.getByRole('button', { name: '复制错误信息' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '复制好了' })).toBeInTheDocument()
    })
    expect(writeText).toHaveBeenCalledWith('IPC 连接超时。已存进度不受影响。')

    // 点击重试后即使仍停留在相同错误信息，按钮也应复位回「复制错误信息」
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: '复制错误信息' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '复制好了' })).toBeNull()
  })

  it('剪贴板写入报错或接口不可用时，保持「复制错误信息」不改字', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockRejectedValue(new Error('denied'))
    setClipboard({ writeText })

    const { rerender } = render(<ProductionBoot error="服务初始化异常" />)
    fireEvent.click(screen.getByRole('button', { name: '复制错误信息' }))

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1)
    })
    expect(screen.getByRole('button', { name: '复制错误信息' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '复制好了' })).toBeNull()

    setClipboard(undefined)
    rerender(<ProductionBoot error="剪贴板缺失场景" />)
    fireEvent.click(screen.getByRole('button', { name: '复制错误信息' }))
    await Promise.resolve()
    expect(screen.getByRole('button', { name: '复制错误信息' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '复制好了' })).toBeNull()
  })

  it('ProductionShell 连接失败时透出真实异常信息，并在重试与打开日志时走宿主通道', async () => {
    const command = vi.fn().mockResolvedValue({ accepted: true, command: 'settings.open-logs-folder' })
    const readShellState = vi.fn().mockRejectedValue(new Error('host-transport-closed'))
    const adapter = {
      getShellState: () => null,
      subscribeShell: () => () => {},
      readShellState,
      command,
      dispose: vi.fn(),
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('未连上主持服务（host-transport-closed）。已存进度不受影响。')
    })
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('主持服务没起来')

    fireEvent.click(screen.getByRole('button', { name: '打开日志文件夹' }))
    await waitFor(() => {
      expect(command).toHaveBeenCalledWith({ command: 'settings.open-logs-folder', payload: {} })
    })

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => {
      expect(readShellState).toHaveBeenCalledTimes(2)
    })
  })
})
