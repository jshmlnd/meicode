import { OnboardingTour, type OnboardingStep } from '@/components/onboarding-tour'
import { useStore } from '../store'

const STEPS: OnboardingStep[] = [
  { target: '.workbench > header button:has(kbd)', title: 'Go anywhere', text: 'Type a file name, or > for every command.' },
  { target: '.side-bar h2', title: 'Your folder', text: 'Files, search, git and the debugger take turns here. The icons on the left switch between them.' },
  { target: '[aria-label="Open files"]', title: 'What you work on', text: 'Tabs can be dragged. The path below them opens the files next to this one.' },
  { target: '.right-bar > header', title: 'The AI, notes and TODO', text: 'Ask for a change and review it. Every run can be taken back, and commands ask first.' },
  { target: '[aria-label^="Notifications"]', title: 'What you missed', text: 'Messages that left the screen are kept here until the window closes.' }
]

export function startTour(): void {
  const s = useStore.getState()
  if (!s.sideView) s.toggleSideBar()
  s.setRightOpen(true)
  useStore.setState({ tour: true })
}

export function Tour() {
  const open = useStore((s) => s.tour)
  return <OnboardingTour steps={STEPS} open={open} onOpenChange={(tour) => useStore.setState({ tour })} />
}
