import { expect } from '@playwright/test'
import { test } from '../../fixtures/login.ts'
import { axiosAuth, clean } from '../../support/axios.ts'

test.describe('Subscriptions UI', () => {
  test.beforeEach(clean)

  test('shows empty state when no subscriptions', async ({ page, goToWithAuth }) => {
    await goToWithAuth('/events/embed/subscriptions', 'test_events_user1')
    await expect(page.getByText('You are not subscribed to any notification.')).toBeVisible()
  })

  test('shows subscriptions after creating one via API', { tag: '@smoke' }, async ({ page, goToWithAuth }) => {
    const user1 = await axiosAuth('test_events_user1')
    await user1.post('/api/subscriptions', {
      topic: { key: 'topic1' },
      title: 'My test subscription',
      sender: { type: 'user', id: 'test_events_user1', name: 'User 1' },
      outputs: ['devices']
    })

    await goToWithAuth('/events/embed/subscriptions', 'test_events_user1')
    await expect(page.getByText('1 subscription')).toBeVisible()
    await expect(page.getByText('My test subscription')).toBeVisible()
  })

  test('a single sender applies to every topic of the subscribe page', async ({ page, goToWithAuth }) => {
    // the personal account is active: a topic left without the sender would fall back to user:test_events_user1
    await goToWithAuth('/events/embed/subscribe?key=topic1,topic2&title=Topic 1,Topic 2&sender=organization:test_events_org1', 'test_events_user1')
    // the switch turns on once the subscription is saved, not on the click itself: check() would read it too early
    const topic2 = page.getByLabel('Topic 2')
    await topic2.click()
    await expect(topic2).toBeChecked()

    const user1 = await axiosAuth('test_events_user1')
    await expect.poll(async () => (await user1.get('/api/subscriptions', { params: { topic: 'topic2' } })).data.results.map((s: any) => `${s.sender?.type}:${s.sender?.id}`))
      .toEqual(['organization:test_events_org1'])
  })

  test('the recap edits the outputs and unsubscribes', async ({ page, goToWithAuth }) => {
    const user1 = await axiosAuth('test_events_user1')
    await user1.post('/api/subscriptions', {
      topic: { key: 'topic1' },
      title: 'My test subscription',
      sender: { type: 'user', id: 'test_events_user1', name: 'User 1' },
      outputs: ['devices']
    })
    const outputs = async () => (await user1.get('/api/subscriptions')).data.results.map((s: any) => s.outputs.sort())

    await goToWithAuth('/events/subscriptions', 'test_events_user1')
    // the outputs are checkboxes for a screen reader, with their state
    const email = page.getByRole('group', { name: 'Also receive' }).getByRole('checkbox', { name: 'By email' })
    await expect(page.getByRole('checkbox', { name: 'On my devices' })).toBeChecked()
    await expect(email).not.toBeChecked()
    await email.click()
    await expect(email).toBeChecked()
    await expect.poll(outputs).toEqual([['devices', 'email']])

    const unsubscribe = page.getByRole('button', { name: 'Unsubscribe' })
    await unsubscribe.click()
    // the confirmation of the menu: .last() alone resolves to the button of the list while the menu
    // is still opening, and clicking it again closes the menu
    await expect(unsubscribe).toHaveCount(2)
    await unsubscribe.last().click()
    await expect(page.getByText('You are not subscribed to any notification.')).toBeVisible()
    await expect.poll(outputs).toEqual([])
  })
})
