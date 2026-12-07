<template>
  <!-- a full page of a host (resize="no"): the search goes in the right drawer, like processings and catalogs;
       below lg it is a floating button at the top right, the list starts under it not to hide the first date -->
  <v-container
    class="pt-16 pt-lg-4"
    data-iframe-height
  >
    <events-list />
    <df-navigation-right>
      <events-search v-model="search" />
    </df-navigation-right>
  </v-container>
</template>

<script lang="ts" setup>
const search = useStringSearchParam('q')
</script>
