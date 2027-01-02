<script setup lang="ts">
/**
 * Being told while the web UI is closed: a switch for this browser, turned on
 * on the phone itself, and for an admin the others that are told.
 */
import { ApiRequestError, type Phone, type PhoneTest } from '@svanschooten/ai-office-contract';
import { Play } from '@lucide/vue';
import { computed, reactive } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { usePhone, usePhones } from '@/api/queries';
import ActionDialog from '@/components/ActionDialog.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import RelTime from '@/components/RelTime.vue';
import { useAction } from '@/lib/action';
import { dateTime } from '@/lib/format';
import { isPhone, isTold, PUSH_REASONS, pushState, subscribe, subscription, unsubscribe } from '@/lib/push';

const state = pushState();
const office = usePhone(() => state === 'ready');
const phones = usePhones(() => may('admin'));
const { busy, error, run } = useAction();

const on = computed(() => isTold(office.data.value, subscription.value));
const here = computed(() => office.data.value?.phone);
const others = computed(() => phones.data.value?.filter(phone => !phone.current) ?? []);
const where = isPhone() ? 'this phone' : 'this browser';
/** An office before 0.8.0 has none of this. */
const old = computed(() => {
  const failed = office.error.value;
  return failed instanceof ApiRequestError && failed.status === 404;
});

async function turnOn() {
  const address = await subscribe(async () => (await api.getNotificationsPhone()).publicKey);
  try {
    const { endpoint, keys: own } = address.toJSON();
    await api.putNotificationsPhone({ endpoint: endpoint!, keys: { p256dh: own!['p256dh']!, auth: own!['auth']! } });
  } catch (failed) {
    await unsubscribe();
    throw failed;
  }
}

async function turnOff() {
  await api.deleteNotificationsPhone();
  await unsubscribe();
}

const toggle = () => {
  delete results['here'];
  return run(on.value ? turnOff : turnOn, [keys.phone, keys.phones]);
};

const results = reactive<Record<string, PhoneTest>>({});
const test = (id: string, send: () => Promise<PhoneTest>) => run(async () => void (results[id] = await send()), [keys.phones, keys.phone]);
const testHere = () => test('here', () => api.postNotificationsPhoneTest());
const testOther = ({ id }: Phone) => test(id, () => api.postNotificationsPhonesByIdTest(id));
const remove = ({ id }: Phone) => run(() => api.deleteNotificationsPhonesById(id), [keys.phones]);

const outcome = ({ sent, why }: PhoneTest) =>
  sent ? 'Sent. Not seen? Look at the notifications of the browser in the settings of the device.' : why;
</script>

<template>
  <fieldset v-if="!old" class="group">
    <legend>With this page closed</legend>
    <p v-if="state !== 'ready'" class="note tone-warn" role="status">{{ PUSH_REASONS[state] }}</p>
    <template v-else>
      <div class="item">
        <label class="row">
          <input type="checkbox" :checked="on" :disabled="busy || office.data.value === undefined" @click.prevent="toggle" />
          <b>Tell me on {{ where }}</b>
        </label>
        <button v-if="on" type="button" class="button small ghost" :disabled="busy" aria-label="Test this device" @click="testHere">
          <Play aria-hidden="true" />Test
        </button>
        <p class="muted about">
          Also while no page of the office is open, of each kind that isn't on <i>none</i>. Sound and popup are the
          device's own settings. The maker of the browser, such as Google or
          Apple, passes it on: it can't read what it says, but sees that something was sent, and when.
        </p>
        <p v-if="on && here?.remembered === false" class="about tone-warn">
          You are signed in here until {{ dateTime(here.expiresAt) }}, and this ends with it. Sign in with
          <b>Remember this browser</b> to keep it.
        </p>
        <p v-if="results['here']" class="about" :class="results['here'].sent ? 'tone-ok' : 'tone-danger'" role="status">
          {{ outcome(results['here']) }}
        </p>
      </div>
      <ErrorNote :error="office.error.value" />
    </template>
    <ErrorNote :error="error" />
    <div v-for="phone in others" :key="phone.id" class="item">
      <span><b>{{ phone.browser }}</b> <span class="muted">is told too, since <RelTime :at="phone.createdAt" /></span></span>
      <span class="row">
        <button type="button" class="button small ghost" :disabled="busy" :aria-label="`Test ${phone.browser}`" @click="testOther(phone)">
          <Play aria-hidden="true" />Test
        </button>
        <ActionDialog
          label="Remove"
          small
          variant="danger"
          :title="`Stop telling ${phone.browser}?`"
          description="It stays signed in. Lost it? Sign it out under Settings, Access: that ends its notifications too."
          :action="() => remove(phone)"
        />
      </span>
      <p v-if="results[phone.id]" class="about" :class="results[phone.id]!.sent ? 'tone-ok' : 'tone-danger'" role="status">
        {{ outcome(results[phone.id]!) }}
      </p>
    </div>
  </fieldset>
</template>

<style scoped>
.group { border: 0; padding: 0; margin: 0; display: grid; gap: var(--space-2); }
.group legend { font-weight: 600; padding: 0 0 var(--space-2); }
.item { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: var(--space-2); }
.about { grid-column: 1 / -1; margin: 0 0 0 24px; font-size: 12px; }
</style>
