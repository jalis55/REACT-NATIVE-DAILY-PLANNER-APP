import { registerRootComponent } from 'expo'
import App from './App'
import { defineBackgroundTasks } from './src/services/notificationService'

// Must be defined at the top level of the entry point so the OS can find the
// handlers when it relaunches the app headlessly for background fetch.
defineBackgroundTasks()

registerRootComponent(App)
