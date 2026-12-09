import type { AlertButton } from 'react-native'
import { colors } from '../theme'

export const Alert = {
  alert(title: string, message?: string, buttons: AlertButton[] = [{ text: 'OK' }]) {
    const dialog = document.createElement('dialog')
    Object.assign(dialog.style, {
      width: 'min(26rem, calc(100vw - 2rem))',
      boxSizing: 'border-box',
      border: `1px solid ${colors.line}`,
      borderRadius: '20px',
      padding: '24px',
      color: colors.ink,
      font: '16px system-ui, sans-serif',
    })
    dialog.setAttribute('aria-label', title)

    const heading = document.createElement('strong')
    heading.textContent = title
    dialog.append(heading)
    if (message) {
      const body = document.createElement('p')
      body.textContent = message
      body.style.whiteSpace = 'pre-wrap'
      dialog.append(body)
    }

    const actions = document.createElement('div')
    Object.assign(actions.style, { display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: '8px', marginTop: '16px' })
    for (const action of buttons) {
      const button = document.createElement('button')
      button.textContent = action.text ?? 'OK'
      Object.assign(button.style, {
        padding: '10px 14px',
        borderRadius: '10px',
        border: 0,
        font: 'inherit',
        cursor: 'pointer',
        background: action.style === 'cancel' ? colors.app : action.style === 'destructive' ? '#B91C1C' : '#166534',
        color: action.style === 'cancel' ? colors.ink : colors.surface,
      })
      if (action.style === 'cancel') button.autofocus = true
      button.addEventListener('click', () => {
        dialog.close()
        action.onPress?.()
      })
      actions.append(button)
    }
    dialog.append(actions)
    dialog.addEventListener('close', () => dialog.remove(), { once: true })
    document.body.append(dialog)
    dialog.showModal()
  },
}
